"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getIsolatedCategoryId } from "@/lib/categoryIsolation";

// --- Helpers ---
async function verifyNotStaff() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");
  const role = user.app_metadata?.role || user.user_metadata?.role;
  if (role === "STAFF") throw new Error("Unauthorized: STAFF cannot access this resource.");
}

function applyDateFilter(query: any, from?: string, to?: string) {
  if (from) query = query.gte("order_date", from);
  if (to) query = query.lte("order_date", to);
  return query;
}

async function getIsolatedProductIds(adminClient: any, isolatedId: number | null): Promise<number[] | null> {
  if (!isolatedId) return null;
  const { data } = await adminClient
    .from("products")
    .select("id")
    .eq("category_id", isolatedId);
  return (data || []).map((p: any) => p.id);
}

// --- Data Fetchers ---

export async function getDashboardData(dateFrom?: string, dateTo?: string) {
  await verifyNotStaff();
  const adminClient = createAdminClient();
  const isolatedId = await getIsolatedCategoryId();
  const catProdIds = await getIsolatedProductIds(adminClient, isolatedId);

  // If isolation is active but category has 0 products
  if (catProdIds !== null && catProdIds.length === 0) {
    return {
      totalRevenue: 0,
      totalOrders: 0,
      avgOrderValue: 0,
      totalPendingOrders: 0,
      totalStock: 0,
      productsSold: 0,
    };
  }

  // Stock query
  let prodStockQuery = adminClient.from("products").select("stock_qty");
  if (isolatedId) {
    prodStockQuery = prodStockQuery.eq("category_id", isolatedId);
  }
  const { data: products } = await prodStockQuery;
  const totalStock = products?.reduce((sum, p) => sum + (p.stock_qty || 0), 0) || 0;

  // If category isolation is active, calculate stats scoped to the isolated category items
  if (catProdIds !== null) {
    let itemsQuery = adminClient
      .from("order_items")
      .select("order_id, quantity, subtotal, orders!inner(status, order_date)")
      .in("product_id", catProdIds);

    if (dateFrom) itemsQuery = itemsQuery.gte("orders.order_date", dateFrom);
    if (dateTo) itemsQuery = itemsQuery.lte("orders.order_date", dateTo);

    const { data: items } = await itemsQuery;

    let totalRevenue = 0;
    const nonCancelledOrderIds = new Set<number>();
    const pendingOrderIds = new Set<number>();
    let productsSold = 0;

    (items || []).forEach((item: any) => {
      const order = Array.isArray(item.orders) ? item.orders[0] : item.orders;
      const status = order?.status;

      if (status !== "CANCELLED") {
        totalRevenue += (item.subtotal || 0);
        nonCancelledOrderIds.add(item.order_id);
        if (status === "PENDING") {
          pendingOrderIds.add(item.order_id);
        }
      }

      if (status === "COMPLETED") {
        productsSold += (item.quantity || 0);
      }
    });

    const totalOrders = nonCancelledOrderIds.size;
    const avgOrderValue = totalOrders > 0 ? (totalRevenue / totalOrders) : 0;
    const totalPendingOrders = pendingOrderIds.size;

    return {
      totalRevenue,
      totalOrders,
      avgOrderValue,
      totalPendingOrders,
      totalStock,
      productsSold,
    };
  }

  // Standard (All Categories) calculation
  let query = adminClient.from("orders").select("total_amount, status");
  query = applyDateFilter(query, dateFrom, dateTo);

  let soldQuery = adminClient.from("orders").select("status, order_items(quantity)");
  soldQuery = applyDateFilter(soldQuery, dateFrom, dateTo);

  const [{ data: orders }, { data: soldOrders }] = await Promise.all([
    query,
    soldQuery,
  ]);

  let totalRevenue = 0;
  let totalOrders = 0;
  let totalPendingOrders = 0;

  orders?.forEach((o) => {
    if (o.status !== "CANCELLED") {
      totalOrders++;
      totalRevenue += (o.total_amount || 0);
      if (o.status === "PENDING") {
        totalPendingOrders++;
      }
    }
  });

  const avgOrderValue = totalOrders > 0 ? (totalRevenue / totalOrders) : 0;

  let productsSold = 0;
  soldOrders?.forEach((o) => {
    if (o.status === "COMPLETED") {
      o.order_items?.forEach((item: any) => {
        productsSold += (item.quantity || 0);
      });
    }
  });

  return {
    totalRevenue,
    totalOrders,
    avgOrderValue,
    totalPendingOrders,
    totalStock,
    productsSold,
  };
}

export async function getRevenueChartData(
  dateFrom?: string,
  dateTo?: string,
  granularity: "day" | "week" | "month" = "day"
) {
  await verifyNotStaff();
  const adminClient = createAdminClient();
  const isolatedId = await getIsolatedCategoryId();
  const catProdIds = await getIsolatedProductIds(adminClient, isolatedId);

  if (catProdIds !== null && catProdIds.length === 0) {
    return [];
  }

  const grouped: Record<string, number> = {};

  if (catProdIds !== null) {
    let itemsQuery = adminClient
      .from("order_items")
      .select("subtotal, orders!inner(order_date, status)")
      .in("product_id", catProdIds)
      .neq("orders.status", "CANCELLED");

    if (dateFrom) itemsQuery = itemsQuery.gte("orders.order_date", dateFrom);
    if (dateTo) itemsQuery = itemsQuery.lte("orders.order_date", dateTo);

    const { data: items } = await itemsQuery;

    (items || []).forEach((it: any) => {
      const order = Array.isArray(it.orders) ? it.orders[0] : it.orders;
      if (!order?.order_date) return;
      const d = new Date(order.order_date);
      let key = "";
      if (granularity === "day") {
        key = d.toISOString().split("T")[0];
      } else if (granularity === "week") {
        const day = d.getDay();
        const diff = d.getDate() - day + (day === 0 ? -6 : 1);
        const weekStart = new Date(d.setDate(diff));
        key = "Week of " + weekStart.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
      } else {
        key = d.toLocaleDateString("en-US", { month: "short", year: "numeric" });
      }
      grouped[key] = (grouped[key] || 0) + (it.subtotal || 0);
    });
  } else {
    let query = adminClient
      .from("orders")
      .select("order_date, total_amount, status")
      .neq("status", "CANCELLED");
    query = applyDateFilter(query, dateFrom, dateTo);
    const { data: orders } = await query;

    orders?.forEach((o) => {
      const d = new Date(o.order_date);
      let key = "";
      if (granularity === "day") {
        key = d.toISOString().split("T")[0];
      } else if (granularity === "week") {
        const day = d.getDay();
        const diff = d.getDate() - day + (day === 0 ? -6 : 1);
        const weekStart = new Date(d.setDate(diff));
        key = "Week of " + weekStart.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
      } else {
        key = d.toLocaleDateString("en-US", { month: "short", year: "numeric" });
      }
      grouped[key] = (grouped[key] || 0) + (o.total_amount || 0);
    });
  }

  const sortedDates = Object.keys(grouped).sort((a, b) => {
    if (granularity === "day") return a.localeCompare(b);
    return new Date(a.replace("Week of ", "")).getTime() - new Date(b.replace("Week of ", "")).getTime();
  });
  
  return sortedDates.map((date) => ({
    date,
    revenue: grouped[date],
  }));
}

export async function getTopProducts(dateFrom?: string, dateTo?: string, limit = 5) {
  await verifyNotStaff();
  const adminClient = createAdminClient();
  const isolatedId = await getIsolatedCategoryId();
  const catProdIds = await getIsolatedProductIds(adminClient, isolatedId);

  if (catProdIds !== null && catProdIds.length === 0) {
    return [];
  }

  let query = adminClient
    .from("orders")
    .select("status, order_items(subtotal, product_id, products(id, name, category_id))")
    .eq("status", "COMPLETED");

  query = applyDateFilter(query, dateFrom, dateTo);
  const { data: orders } = await query;
  
  const agg: Record<string, number> = {};
  orders?.forEach((o) => {
    o.order_items?.forEach((item: any) => {
      const p = Array.isArray(item.products) ? item.products[0] : item.products;
      if (isolatedId && p?.category_id !== isolatedId && !catProdIds?.includes(item.product_id)) {
        return;
      }
      const pName = p?.name || "Unknown Product";
      agg[pName] = (agg[pName] || 0) + (item.subtotal || 0);
    });
  });

  return Object.entries(agg)
    .map(([name, revenue]) => ({ name, revenue }))
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, limit);
}

export async function getLowStockProducts(threshold: number = 1) {
  await verifyNotStaff();
  const adminClient = createAdminClient();
  const isolatedId = await getIsolatedCategoryId();
  
  let query = adminClient
    .from("products")
    .select("id, name, product_code, stock_qty, category:categories(name)")
    .lte("stock_qty", threshold);

  if (isolatedId) {
    query = query.eq("category_id", isolatedId);
  }

  const { data: products } = await query.order("stock_qty", { ascending: true });
    
  return products?.map((p) => ({
    id: p.id,
    code: p.product_code,
    name: p.name,
    category: Array.isArray(p.category) ? (p.category[0] as any)?.name : (p.category as any)?.name || "Unknown",
    stock_qty: p.stock_qty,
  })) || [];
}

export async function getTodaySnapshot() {
  await verifyNotStaff();
  const adminClient = createAdminClient();
  const isolatedId = await getIsolatedCategoryId();
  const catProdIds = await getIsolatedProductIds(adminClient, isolatedId);
  const todayStr = new Date().toISOString().split("T")[0];

  if (catProdIds !== null) {
    if (catProdIds.length === 0) {
      return { todayRevenue: 0, todayOrders: 0, lastOrderTime: null };
    }

    const { data: items } = await adminClient
      .from("order_items")
      .select("order_id, subtotal, orders!inner(id, total_amount, status, created_at)")
      .in("product_id", catProdIds)
      .gte("orders.created_at", `${todayStr}T00:00:00Z`)
      .lte("orders.created_at", `${todayStr}T23:59:59Z`);

    let todayRevenue = 0;
    const orderSet = new Set<number>();
    let lastOrderTime: string | null = null;

    (items || []).forEach((item: any) => {
      const order = Array.isArray(item.orders) ? item.orders[0] : item.orders;
      if (order?.status !== "CANCELLED") {
        todayRevenue += (item.subtotal || 0);
        orderSet.add(item.order_id);
        if (!lastOrderTime || new Date(order.created_at) > new Date(lastOrderTime)) {
          lastOrderTime = order.created_at;
        }
      }
    });

    return {
      todayRevenue,
      todayOrders: orderSet.size,
      lastOrderTime,
    };
  }

  const { data: orders } = await adminClient
    .from("orders")
    .select("total_amount, status, created_at")
    .gte("created_at", `${todayStr}T00:00:00Z`)
    .lte("created_at", `${todayStr}T23:59:59Z`)
    .order("created_at", { ascending: false });

  let todayRevenue = 0;
  let todayOrders = 0;
  let lastOrderTime = null;

  if (orders && orders.length > 0) {
    lastOrderTime = orders[0].created_at;
    orders.forEach((o) => {
      if (o.status !== "CANCELLED") {
        todayOrders++;
        todayRevenue += (o.total_amount || 0);
      }
    });
  }

  return {
    todayRevenue,
    todayOrders,
    lastOrderTime,
  };
}

export async function getRecentOrders(limit = 5) {
  await verifyNotStaff();
  const adminClient = createAdminClient();
  const isolatedId = await getIsolatedCategoryId();
  const catProdIds = await getIsolatedProductIds(adminClient, isolatedId);

  if (catProdIds !== null) {
    if (catProdIds.length === 0) return [];

    const { data: items } = await adminClient
      .from("order_items")
      .select("order_id")
      .in("product_id", catProdIds)
      .limit(50);

    const orderIds = Array.from(new Set((items || []).map((it: any) => it.order_id)));
    if (orderIds.length === 0) return [];

    const { data: orders } = await adminClient
      .from("orders")
      .select("id, order_no, total_amount, status, customer:customers(name)")
      .in("id", orderIds)
      .order("created_at", { ascending: false })
      .limit(limit);

    return orders?.map((o) => ({
      id: o.id,
      order_no: o.order_no,
      amount: o.total_amount,
      status: o.status,
      customer_name: Array.isArray(o.customer) ? (o.customer[0] as any)?.name : (o.customer as any)?.name || "Walk-in Customer",
    })) || [];
  }

  const { data: orders } = await adminClient
    .from("orders")
    .select("id, order_no, total_amount, status, customer:customers(name)")
    .order("created_at", { ascending: false })
    .limit(limit);

  return orders?.map((o) => ({
    id: o.id,
    order_no: o.order_no,
    amount: o.total_amount,
    status: o.status,
    customer_name: Array.isArray(o.customer) ? (o.customer[0] as any)?.name : (o.customer as any)?.name || "Walk-in Customer",
  })) || [];
}

export async function getOutstandingDues() {
  await verifyNotStaff();
  const adminClient = createAdminClient();
  const isolatedId = await getIsolatedCategoryId();
  const catProdIds = await getIsolatedProductIds(adminClient, isolatedId);

  let query = adminClient
    .from("orders")
    .select("id, total_amount, status, payments(amount)")
    .neq("status", "CANCELLED");

  if (catProdIds !== null) {
    if (catProdIds.length === 0) return 0;
    const { data: items } = await adminClient
      .from("order_items")
      .select("order_id, subtotal")
      .in("product_id", catProdIds);

    const itemSubtotalsByOrder = new Map<number, number>();
    (items || []).forEach((it: any) => {
      itemSubtotalsByOrder.set(it.order_id, (itemSubtotalsByOrder.get(it.order_id) || 0) + (Number(it.subtotal) || 0));
    });

    const orderIds = Array.from(itemSubtotalsByOrder.keys());
    if (orderIds.length === 0) return 0;

    query = query.in("id", orderIds);
    const { data: orders } = await query;
    let totalOutstanding = 0;

    orders?.forEach((o) => {
      const orderTotal = itemSubtotalsByOrder.get(o.id) ?? (o.total_amount || 0);
      const paid = o.payments?.reduce((sum: number, p: any) => sum + (p.amount || 0), 0) || 0;
      if (orderTotal > paid) {
        totalOutstanding += (orderTotal - paid);
      }
    });

    return totalOutstanding;
  }

  const { data: orders } = await query;
  let totalOutstanding = 0;

  orders?.forEach((o) => {
    const paid = o.payments?.reduce((sum: number, p: any) => sum + (p.amount || 0), 0) || 0;
    if (o.total_amount > paid) {
      totalOutstanding += (o.total_amount - paid);
    }
  });

  return totalOutstanding;
}

export async function getDashboardSummary(
  dateFrom?: string,
  dateTo?: string,
  chartGranularity: "day" | "week" | "month" = "day"
) {
  const [
    kpis,
    chartData,
    topProducts,
    todaySnap,
    recentOrders,
    dues,
  ] = await Promise.all([
    getDashboardData(dateFrom, dateTo),
    getRevenueChartData(dateFrom, dateTo, chartGranularity),
    getTopProducts(dateFrom, dateTo, 5),
    getTodaySnapshot(),
    getRecentOrders(5),
    getOutstandingDues(),
  ]);

  return {
    kpis,
    chartData,
    topProducts,
    todaySnap,
    recentOrders,
    dues,
  };
}
