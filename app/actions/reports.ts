"use server";

import { connection } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { getIsolatedCategoryId } from "@/lib/categoryIsolation";

// Helpers
async function verifyNotStaff() {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    const role = user.app_metadata?.role || user.user_metadata?.role;
    if (role === "STAFF") throw new Error("Unauthorized: STAFF cannot access this resource.");
  } catch (err: any) {
    if (err?.message?.startsWith("Unauthorized")) throw err;
  }
}
function applyDateFilter(query: any, from?: string, to?: string, dateColumn = "created_at") {
  if (from) {
    const fromIso = new Date(`${from}T00:00:00+05:30`).toISOString();
    query = query.gte(dateColumn, fromIso);
  }
  if (to) {
    const toIso = new Date(`${to}T23:59:59.999+05:30`).toISOString();
    query = query.lte(dateColumn, toIso);
  }
  return query;
}

// 0. Categories for Reports Filter
export async function getReportCategories(): Promise<{ id: number; name: string }[]> {
  await verifyNotStaff();
  try {
    await connection();
  } catch {}
  const adminClient = createAdminClient();
  const isolatedId = await getIsolatedCategoryId();

  let query = adminClient
    .from("categories")
    .select("id, name")
    .order("name", { ascending: true });

  if (isolatedId) {
    query = query.eq("id", isolatedId);
  }

  const { data, error } = await query;

  if (error || !data) {
    console.error("Error fetching categories for reports:", error);
    return [];
  }
  return data;
}

// 1. Revenue & Payments
export async function getRevenuePaymentData(from?: string, to?: string, categoryId?: string) {
  await verifyNotStaff();
  try {
    await connection();
  } catch {}
  const adminClient = createAdminClient();

  // Fetch all non-cancelled orders with payments, customers, and items in the selected date range
  let ordersQuery = adminClient
    .from("orders")
    .select(`
      id,
      order_no,
      order_date,
      total_amount,
      status,
      sale_type,
      created_at,
      customer:customers(name),
      payments(id, amount, payment_mode, payment_type, payment_date),
      order_items(id, quantity, subtotal, products(id, category_id))
    `)
    .neq("status", "CANCELLED")
    .order("created_at", { ascending: false });

  ordersQuery = applyDateFilter(ordersQuery, from, to);

  const { data: rawOrders, error: ordersError } = await ordersQuery;

  if (ordersError) {
    console.error("Orders fetch error in getRevenuePaymentData:", ordersError);
  }

  let orders = rawOrders || [];
  const isolatedId = await getIsolatedCategoryId();
  const catId = isolatedId !== null ? isolatedId : (categoryId && categoryId !== "ALL" ? Number(categoryId) : null);

  if (catId !== null) {
    orders = orders.filter((o: any) =>
      o.order_items?.some((item: any) => {
        const prod = Array.isArray(item.products) ? item.products[0] : item.products;
        return prod?.category_id === catId;
      })
    );
  }

  let totalRevenue = 0;
  let totalOutstandingDues = 0;
  let cashRev = 0;
  let upiRev = 0;
  let advanceCount = 0;
  let fullCount = 0;
  let retailRevenue = 0;
  let wholesaleRevenue = 0;
  let retailOrdersCount = 0;
  let wholesaleOrdersCount = 0;
  let retailCollected = 0;
  let wholesaleCollected = 0;
  let retailOutstanding = 0;
  let wholesaleOutstanding = 0;
  const dailyRev: Record<string, { cash: number; upi: number; total: number; retail: number; wholesale: number }> = {};
  const transactions: any[] = [];

  orders.forEach((o: any) => {
    const isWholesale = (o.sale_type || 'RETAIL') === 'WHOLESALE';
    const matchingItems = catId !== null
      ? o.order_items?.filter((item: any) => {
          const prod = Array.isArray(item.products) ? item.products[0] : item.products;
          return prod?.category_id === catId;
        }) || []
      : o.order_items || [];

    const orderTotal = catId !== null
      ? matchingItems.reduce((sum: number, item: any) => sum + (Number(item.subtotal) || 0), 0)
      : (Number(o.total_amount) || 0);

    totalRevenue += orderTotal;
    if (isWholesale) {
      wholesaleRevenue += orderTotal;
      wholesaleOrdersCount++;
    } else {
      retailRevenue += orderTotal;
      retailOrdersCount++;
    }

    const orderPayments = o.payments || [];
    const paid = orderPayments.reduce((sum: number, p: any) => sum + (Number(p.amount) || 0), 0);

    if (orderTotal > paid) {
      const due = orderTotal - paid;
      totalOutstandingDues += due;
      if (isWholesale) wholesaleOutstanding += due;
      else retailOutstanding += due;
    }

    if (isWholesale) wholesaleCollected += paid;
    else retailCollected += paid;

    const custObj = Array.isArray(o.customer) ? o.customer[0] : (o.customer || (Array.isArray(o.customers) ? o.customers[0] : o.customers));
    const custName = custObj?.name || "Walk-in";

    orderPayments.forEach((p: any) => {
      const amt = Number(p.amount) || 0;
      if (p.payment_mode === "CASH") cashRev += amt;
      else if (p.payment_mode === "ONLINE") upiRev += amt;

      if (p.payment_type === "ADVANCE") advanceCount++;
      else fullCount++;

      const pDate = p.payment_date || o.order_date || o.created_at;
      const dateStr = pDate
        ? new Date(pDate).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })
        : new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

      if (!dailyRev[dateStr]) dailyRev[dateStr] = { cash: 0, upi: 0, total: 0, retail: 0, wholesale: 0 };
      if (p.payment_mode === "CASH") dailyRev[dateStr].cash += amt;
      else if (p.payment_mode === "ONLINE") dailyRev[dateStr].upi += amt;
      dailyRev[dateStr].total += amt;
      if (isWholesale) dailyRev[dateStr].wholesale += amt;
      else dailyRev[dateStr].retail += amt;

      transactions.push({
        date: new Date(pDate).toLocaleDateString("en-IN", {
          month: "short",
          day: "numeric",
          year: "numeric",
          timeZone: "Asia/Kolkata",
        }),
        orderNo: o.order_no || "-",
        customer: custName,
        mode: p.payment_mode || "UNKNOWN",
        amount: amt,
        saleType: isWholesale ? "WHOLESALE" : "RETAIL",
      });
    });
  });

  // If there are orders in range with no payments recorded yet, include their order date with 0 so chart still shows the timeline
  if (Object.keys(dailyRev).length === 0 && orders.length > 0) {
    orders.forEach((o: any) => {
      const oDate = o.created_at
        ? new Date(o.created_at).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })
        : new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
      if (!dailyRev[oDate]) dailyRev[oDate] = { cash: 0, upi: 0, total: 0, retail: 0, wholesale: 0 };
    });
  }

  const chartData = Object.keys(dailyRev)
    .sort()
    .map((date) => ({
      date: new Date(date + "T12:00:00+05:30").toLocaleDateString("en-IN", {
        month: "short",
        day: "numeric",
        timeZone: "Asia/Kolkata",
      }),
      cash: dailyRev[date].cash,
      upi: dailyRev[date].upi,
      total: dailyRev[date].total,
      retail: dailyRev[date].retail || 0,
      wholesale: dailyRev[date].wholesale || 0,
    }));

  return {
    totalRevenue,
    cashRev,
    upiRev,
    outstandingDues: totalOutstandingDues,
    chartData,
    paymentModeSplit: [
      { name: "CASH", value: cashRev },
      { name: "ONLINE", value: upiRev },
    ],
    orderTypeSplit: [
      { name: "Advance/Booking", value: advanceCount },
      { name: "Full Payment", value: fullCount },
    ],
    saleTypeSplit: {
      retail: {
        revenue: retailRevenue,
        collected: retailCollected,
        outstanding: retailOutstanding,
        ordersCount: retailOrdersCount,
        aov: retailOrdersCount > 0 ? (retailRevenue / retailOrdersCount) : 0,
        pct: totalRevenue > 0 ? Math.round((retailRevenue / totalRevenue) * 100) : 0,
      },
      wholesale: {
        revenue: wholesaleRevenue,
        collected: wholesaleCollected,
        outstanding: wholesaleOutstanding,
        ordersCount: wholesaleOrdersCount,
        aov: wholesaleOrdersCount > 0 ? (wholesaleRevenue / wholesaleOrdersCount) : 0,
        pct: totalRevenue > 0 ? Math.round((wholesaleRevenue / totalRevenue) * 100) : 0,
      },
      donut: [
        { name: "Retail", value: retailRevenue, count: retailOrdersCount },
        { name: "Wholesale", value: wholesaleRevenue, count: wholesaleOrdersCount },
      ],
    },
    transactions,
  };
}

// 2. Sales Analytics
export async function getSalesAnalyticsData(from?: string, to?: string, categoryId?: string) {
  await verifyNotStaff();
  try {
    await connection();
  } catch {}
  const adminClient = createAdminClient();

  let ordersQuery = adminClient.from("orders").select("id, total_amount, status, created_at, sale_type, order_items(quantity, subtotal, products(id, name, category_id))");
  ordersQuery = applyDateFilter(ordersQuery, from, to);
  const { data: rawOrders } = await ordersQuery;

  let orders = rawOrders || [];
  const isolatedId = await getIsolatedCategoryId();
  const catId = isolatedId !== null ? isolatedId : (categoryId && categoryId !== "ALL" ? Number(categoryId) : null);

  let totalOrders = 0;
  let totalRevenue = 0;
  let itemsSold = 0;
  let cancelledOrders = 0;
  let retailSalesRevenue = 0;
  let wholesaleSalesRevenue = 0;
  let retailSalesOrders = 0;
  let wholesaleSalesOrders = 0;
  let retailItemsSold = 0;
  let wholesaleItemsSold = 0;

  const dailyOrders: Record<string, number> = {};
  const productStats: Record<string, { revenue: number, qty: number }> = {};
  const categoryStats: Record<number, number> = {}; // category_id -> revenue
  const categoryCountStats: Record<number, number> = {}; // category_id -> sales count (qty sold)

  orders.forEach(o => {
    // If category filter is active, check if order has items in this category
    const matchingItems = o.order_items?.filter((item: any) => {
      const p = Array.isArray(item.products) ? item.products[0] : item.products;
      return catId === null || p?.category_id === catId;
    }) || [];

    if (catId !== null && matchingItems.length === 0) {
      return;
    }

    if (o.status === "CANCELLED") {
      cancelledOrders++;
    } else {
      totalOrders++;
      const isWholesale = (o.sale_type || 'RETAIL') === 'WHOLESALE';
      const orderRevenue = catId !== null
        ? matchingItems.reduce((sum: number, item: any) => sum + (Number(item.subtotal) || 0), 0)
        : (Number(o.total_amount) || 0);

      totalRevenue += orderRevenue;
      if (isWholesale) {
        wholesaleSalesOrders++;
        wholesaleSalesRevenue += orderRevenue;
      } else {
        retailSalesOrders++;
        retailSalesRevenue += orderRevenue;
      }

      const dateStr = o.created_at
        ? new Date(o.created_at).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })
        : new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
      dailyOrders[dateStr] = (dailyOrders[dateStr] || 0) + 1;

      matchingItems.forEach((item: any) => {
        const qty = Number(item.quantity) || 0;
        const subtotal = Number(item.subtotal) || 0;
        itemsSold += qty;
        if (isWholesale) wholesaleItemsSold += qty;
        else retailItemsSold += qty;
        
        const p = Array.isArray(item.products) ? item.products[0] : item.products;
        const pName = p?.name || "Unknown Product";
        const pCat = p?.category_id;
        
        if (!productStats[pName]) productStats[pName] = { revenue: 0, qty: 0 };
        productStats[pName].revenue += subtotal;
        productStats[pName].qty += qty;

        if (pCat) {
          categoryStats[pCat] = (categoryStats[pCat] || 0) + subtotal;
          categoryCountStats[pCat] = (categoryCountStats[pCat] || 0) + qty;
        }
      });
    }
  });

  const ordersOverTime = Object.keys(dailyOrders).sort().map(date => ({
    date: new Date(date + "T12:00:00+05:30").toLocaleDateString("en-IN", { month: "short", day: "numeric", timeZone: "Asia/Kolkata" }),
    count: dailyOrders[date]
  }));

  // Fetch all products from catalog to track sold vs unsold
  let productsQuery = adminClient
    .from("products")
    .select("id, name, product_code, stock_qty, default_selling_price, category_id, category:categories(name)")
    .order("name");
  if (catId !== null) {
    productsQuery = productsQuery.eq("category_id", catId);
  }
  const { data: rawCatalogProducts } = await productsQuery;
  const catalogProducts = rawCatalogProducts || [];

  const soldProductsList: any[] = [];
  const unsoldProductsList: any[] = [];

  catalogProducts.forEach((p: any) => {
    const stats = productStats[p.name];
    const catName = Array.isArray(p.category) ? p.category[0]?.name : (p.category as any)?.name || "Uncategorized";
    const itemInfo = {
      id: p.id,
      name: p.name,
      code: p.product_code || "-",
      category: catName,
      stockQty: p.stock_qty || 0,
      price: Number(p.default_selling_price) || 0,
      qty: stats?.qty || 0,
      revenue: stats?.revenue || 0,
      isSold: !!(stats && stats.qty > 0)
    };

    if (stats && stats.qty > 0) {
      soldProductsList.push(itemInfo);
    } else {
      unsoldProductsList.push(itemInfo);
    }
  });

  // Also include any sold products that might not match active catalog items
  const catalogProductNames = new Set(catalogProducts.map((p: any) => p.name));
  Object.entries(productStats).forEach(([name, stats]) => {
    if (!catalogProductNames.has(name) && stats.qty > 0) {
      soldProductsList.push({
        id: name,
        name,
        code: "-",
        category: "General",
        stockQty: 0,
        price: 0,
        qty: stats.qty,
        revenue: stats.revenue,
        isSold: true
      });
    }
  });

  soldProductsList.sort((a, b) => b.qty - a.qty);
  unsoldProductsList.sort((a, b) => (b.stockQty || 0) - (a.stockQty || 0));

  const topProducts = soldProductsList.slice().sort((a, b) => b.revenue - a.revenue);
  const topProductsByQty = soldProductsList;

  // Fetch category names for the donut
  const catIds = Array.from(new Set([...Object.keys(categoryStats), ...Object.keys(categoryCountStats)])).map(Number);
  let categorySplit: any[] = [];
  let categoryCountSplit: any[] = [];
  if (catIds.length > 0) {
    const { data: categories } = await adminClient.from("categories").select("id, name").in("id", catIds);
    categorySplit = categories?.map(c => ({
      name: c.name,
      value: categoryStats[c.id] || 0
    })).filter(c => c.value > 0) || [];

    categoryCountSplit = categories?.map(c => ({
      name: c.name,
      value: categoryCountStats[c.id] || 0
    })).filter(c => c.value > 0) || [];
  }

  return {
    totalOrders,
    avgOrderValue: totalOrders > 0 ? (totalRevenue / totalOrders) : 0,
    itemsSold,
    cancelledOrders,
    saleTypeAnalytics: {
      retail: {
        revenue: retailSalesRevenue,
        orders: retailSalesOrders,
        itemsSold: retailItemsSold,
        aov: retailSalesOrders > 0 ? Math.round(retailSalesRevenue / retailSalesOrders) : 0,
        revenuePct: totalRevenue > 0 ? Math.round((retailSalesRevenue / totalRevenue) * 100) : 0,
        volumePct: itemsSold > 0 ? Math.round((retailItemsSold / itemsSold) * 100) : 0,
      },
      wholesale: {
        revenue: wholesaleSalesRevenue,
        orders: wholesaleSalesOrders,
        itemsSold: wholesaleItemsSold,
        aov: wholesaleSalesOrders > 0 ? Math.round(wholesaleSalesRevenue / wholesaleSalesOrders) : 0,
        revenuePct: totalRevenue > 0 ? Math.round((wholesaleSalesRevenue / totalRevenue) * 100) : 0,
        volumePct: itemsSold > 0 ? Math.round((wholesaleItemsSold / itemsSold) * 100) : 0,
      },
    },
    ordersOverTime,
    topProducts,
    topProductsByQty,
    soldProducts: soldProductsList,
    unsoldProducts: unsoldProductsList,
    catalogSummary: {
      total: catalogProducts.length,
      soldCount: soldProductsList.length,
      unsoldCount: unsoldProductsList.length,
      soldPct: catalogProducts.length > 0 ? Math.round((soldProductsList.length / catalogProducts.length) * 100) : 0,
      unsoldPct: catalogProducts.length > 0 ? Math.round((unsoldProductsList.length / catalogProducts.length) * 100) : 0,
      unsoldStockUnits: unsoldProductsList.reduce((sum, p) => sum + (p.stockQty || 0), 0)
    },
    categorySplit,
    categoryCountSplit
  };
}

// 3. Inventory Intelligence
export async function getInventoryData(categoryId?: string) {
  await verifyNotStaff();
  try {
    await connection();
  } catch {}
  const adminClient = createAdminClient();

  const ninetyDaysAgo = new Date();
  ninetyDaysAgo.setDate(ninetyDaysAgo.getDate() - 90);

  const [
    { data: rawProducts },
    { data: orderItems }
  ] = await Promise.all([
    adminClient.from("products").select("id, product_code, name, stock_qty, cost_price, category_id, category:categories(id, name)"),
    adminClient
      .from("order_items")
      .select("product_id, quantity, orders!inner(status, created_at)")
      .eq("orders.status", "COMPLETED")
      .gte("orders.created_at", ninetyDaysAgo.toISOString())
  ]);

  let products = (rawProducts || []) as any[];
  const isolatedId = await getIsolatedCategoryId();
  const catId = isolatedId !== null ? isolatedId : (categoryId && categoryId !== "ALL" ? Number(categoryId) : null);

  if (catId !== null) {
    products = products.filter(p => {
      const cat = Array.isArray(p.category) ? p.category[0] : p.category;
      return p.category_id === catId || cat?.id === catId;
    });
  }

  const productSalesQty: Record<number, number> = {};
  orderItems?.forEach((item: any) => {
    productSalesQty[item.product_id] = (productSalesQty[item.product_id] || 0) + (item.quantity || 0);
  });

  let totalSkus = 0;
  let totalStockQty = 0;
  let stockValue = 0;
  let outOfStock = 0;
  const catStockMap: Record<string, number> = {};

  products.forEach((p: any) => {
    totalSkus++;
    totalStockQty += (p.stock_qty || 0);
    stockValue += ((p.stock_qty || 0) * (p.cost_price || 0));
    if (p.stock_qty === 0) outOfStock++;
    
    const cat = Array.isArray(p.category) ? p.category[0] : p.category;
    const catName = cat?.name || "Uncategorized";
    catStockMap[catName] = (catStockMap[catName] || 0) + (p.stock_qty || 0);
  });

  const stockByCategory = Object.entries(catStockMap).map(([name, qty]) => ({ name, qty }));

  const fastMoving = products.map(p => ({
    name: p.name,
    qtySold: productSalesQty[p.id] || 0
  })).sort((a, b) => b.qtySold - a.qtySold).slice(0, 10).filter(p => p.qtySold > 0);

  const deadStock = products.filter(p => p.stock_qty > 0 && (!productSalesQty[p.id] || productSalesQty[p.id] === 0)).map(p => ({
    code: p.product_code,
    name: p.name,
    stock: p.stock_qty
  }));

  return {
    totalSkus,
    totalStockQty,
    stockValue,
    outOfStock,
    stockByCategory,
    fastMoving,
    deadStock
  };
}

// 4. Customer Insights
export async function getCustomerInsightsData(from?: string, to?: string, categoryId?: string) {
  await verifyNotStaff();
  try {
    await connection();
  } catch {}
  const adminClient = createAdminClient();

  let newCustomersQuery = adminClient.from("customers").select("id", { count: 'exact' });
  newCustomersQuery = applyDateFilter(newCustomersQuery, from, to);

  // We need to fetch all non-cancelled orders in range to find repeat behavior and lifetime value
  let ordersQuery = adminClient
    .from("orders")
    .select("customer_id, total_amount, created_at, payments(amount), order_items(quantity, subtotal, products(id, category_id))")
    .neq("status", "CANCELLED");
  ordersQuery = applyDateFilter(ordersQuery, from, to);
  
  let custGrowthQuery = adminClient.from("customers").select("created_at");
  custGrowthQuery = applyDateFilter(custGrowthQuery, from, to);

  const [
    { count: totalCustomers },
    { count: newCustomersCount },
    { data: rawOrders },
    { data: custGrowthData }
  ] = await Promise.all([
    adminClient.from("customers").select("*", { count: 'exact', head: true }),
    newCustomersQuery,
    ordersQuery,
    custGrowthQuery
  ]);

  const newCustomers = newCustomersCount || 0;
  const isolatedId = await getIsolatedCategoryId();
  const catId = isolatedId !== null ? isolatedId : (categoryId && categoryId !== "ALL" ? Number(categoryId) : null);

  let orders = rawOrders || [];
  if (catId !== null) {
    orders = orders.filter((o: any) =>
      o.order_items?.some((item: any) => {
        const p = Array.isArray(item.products) ? item.products[0] : item.products;
        return p?.category_id === catId;
      })
    );
  }

  const customerSpend: Record<number, number> = {};
  const customerOrderCount: Record<number, number> = {};
  const customerDues: Record<number, number> = {};

  orders.forEach(o => {
    if (!o.customer_id) return; // Skip walk-ins for some metrics
    
    const matchingItems = o.order_items?.filter((item: any) => {
      const p = Array.isArray(item.products) ? item.products[0] : item.products;
      return catId === null || p?.category_id === catId;
    }) || [];

    const orderSpend = catId !== null
      ? matchingItems.reduce((sum: number, i: any) => sum + (Number(i.subtotal) || 0), 0)
      : (Number(o.total_amount) || 0);

    customerSpend[o.customer_id] = (customerSpend[o.customer_id] || 0) + orderSpend;
    customerOrderCount[o.customer_id] = (customerOrderCount[o.customer_id] || 0) + 1;
    
    const paid = o.payments?.reduce((sum: number, p: any) => sum + (Number(p.amount) || 0), 0) || 0;
    if ((o.total_amount || 0) > paid) {
      customerDues[o.customer_id] = (customerDues[o.customer_id] || 0) + ((o.total_amount || 0) - paid);
    }
  });

  let repeatCustomers = 0;
  Object.values(customerOrderCount).forEach(count => {
    if (count > 1) repeatCustomers++;
  });

  const totalRangeSpend = Object.values(customerSpend).reduce((sum, val) => sum + val, 0);
  const uniqueCustomersInRange = Object.keys(customerSpend).length;
  const avgLifetimeValue = uniqueCustomersInRange > 0 ? (totalRangeSpend / uniqueCustomersInRange) : 0;

  // Fetch names for top 10 spenders and top dues
  const topSpenderIds = Object.entries(customerSpend).sort((a,b) => b[1] - a[1]).slice(0, 10).map(e => Number(e[0]));
  const topDuesIds = Object.entries(customerDues).sort((a,b) => b[1] - a[1]).slice(0, 10).map(e => Number(e[0]));

  const fetchIds = Array.from(new Set([...topSpenderIds, ...topDuesIds]));
  let customerNames: Record<number, string> = {};
  if (fetchIds.length > 0) {
    const { data: custInfo } = await adminClient.from("customers").select("id, name").in("id", fetchIds);
    custInfo?.forEach(c => { customerNames[c.id] = c.name });
  }

  const topCustomers = topSpenderIds.map(id => ({
    name: customerNames[id] || "Unknown",
    spend: customerSpend[id]
  }));

  const topOutstanding = topDuesIds.map(id => ({
    name: customerNames[id] || "Unknown",
    owed: customerDues[id]
  }));

  // Customer Growth over time
  // For growth, we should look at customers created over the period
  const dailyGrowth: Record<string, number> = {};
  custGrowthData?.forEach(c => {
    const d = c.created_at ? c.created_at.split('T')[0] : new Date().toISOString().split('T')[0];
    dailyGrowth[d] = (dailyGrowth[d] || 0) + 1;
  });
  
  const customerGrowth = Object.keys(dailyGrowth).sort().map(d => ({
    date: new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
    count: dailyGrowth[d]
  }));

  return {
    totalCustomers: totalCustomers || 0,
    newCustomers,
    repeatCustomers,
    avgLifetimeValue,
    topCustomers,
    customerGrowth,
    topOutstanding
  };
}

// 5. Profit & Expenses
export async function getProfitExpensesData(from?: string, to?: string, categoryId?: string) {
  await verifyNotStaff();
  try {
    await connection();
  } catch {}
  const adminClient = createAdminClient();

  // Revenue & COGS
  let ordersQuery = adminClient
    .from("orders")
    .select("id, total_amount, created_at, order_items(quantity, subtotal, products(id, cost_price, category_id))")
    .eq("status", "COMPLETED");
  ordersQuery = applyDateFilter(ordersQuery, from, to);

  let expensesQuery = adminClient.from("expenses").select("amount, description, datetime");
  // expenses uses `datetime` column
  expensesQuery = applyDateFilter(expensesQuery, from, to, "datetime");

  const [
    { data: rawOrders },
    { data: expenses }
  ] = await Promise.all([
    ordersQuery,
    expensesQuery
  ]);

  let orders = rawOrders || [];
  const isolatedId = await getIsolatedCategoryId();
  const catId = isolatedId !== null ? isolatedId : (categoryId && categoryId !== "ALL" ? Number(categoryId) : null);

  let totalRevenue = 0;
  let totalCOGS = 0; // Cost of Goods Sold
  const dailyRev: Record<string, number> = {};

  orders.forEach(o => {
    const matchingItems = o.order_items?.filter((item: any) => {
      const p = Array.isArray(item.products) ? item.products[0] : item.products;
      return catId === null || p?.category_id === catId;
    }) || [];

    if (catId !== null && matchingItems.length === 0) {
      return;
    }

    const orderRevenue = catId !== null
      ? matchingItems.reduce((sum: number, item: any) => sum + (Number(item.subtotal) || 0), 0)
      : (Number(o.total_amount) || 0);

    totalRevenue += orderRevenue;
    const dateStr = o.created_at ? o.created_at.split('T')[0] : new Date().toISOString().split('T')[0];
    dailyRev[dateStr] = (dailyRev[dateStr] || 0) + orderRevenue;

    matchingItems.forEach((item: any) => {
      const p = Array.isArray(item.products) ? item.products[0] : item.products;
      const cp = Number(p?.cost_price) || 0;
      totalCOGS += (cp * (Number(item.quantity) || 0));
    });
  });

  const grossProfit = totalRevenue - totalCOGS;
  const grossMargin = totalRevenue > 0 ? (grossProfit / totalRevenue) * 100 : 0;

  let totalExpenses = 0;
  const dailyExp: Record<string, number> = {};
  const expCategories: Record<string, number> = {};

  expenses?.forEach(e => {
    const amt = e.amount || 0;
    totalExpenses += amt;
    const dateStr = e.datetime ? e.datetime.split('T')[0] : new Date().toISOString().split('T')[0];
    dailyExp[dateStr] = (dailyExp[dateStr] || 0) + amt;

    // Simple keyword based categorization for donut chart
    const desc = e.description.toLowerCase();
    let category = "Miscellaneous";
    if (desc.includes("rent")) category = "Rent";
    else if (desc.includes("transport") || desc.includes("travel") || desc.includes("fuel")) category = "Transport";
    else if (desc.includes("supply") || desc.includes("material")) category = "Supplies";
    else if (desc.includes("salary") || desc.includes("wage")) category = "Payroll";
    expCategories[category] = (expCategories[category] || 0) + amt;
  });

  const netProfit = grossProfit - totalExpenses;
  const netMargin = totalRevenue > 0 ? (netProfit / totalRevenue) * 100 : 0;

  const expenseBreakdown = Object.entries(expCategories)
    .map(([name, value]) => ({ name, value }))
    .sort((a,b) => b.value - a.value);

  // Combine Daily Data for area chart & margin line chart
  const allDates = Array.from(new Set([...Object.keys(dailyRev), ...Object.keys(dailyExp)])).sort();
  const revenueVsExpenses = allDates.map(d => ({
    date: new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
    revenue: dailyRev[d] || 0,
    expense: dailyExp[d] || 0,
    grossMarginPct: dailyRev[d] ? (((dailyRev[d] || 0) - (dailyRev[d] ? (dailyRev[d]/totalRevenue)*totalCOGS : 0)) / dailyRev[d]) * 100 : 0, // approximation for daily margin
  }));

  // Actually, calculating daily margin accurately needs daily COGS. Let's calculate daily COGS.
  const dailyCOGS: Record<string, number> = {};
  orders?.forEach(o => {
    const dateStr = o.created_at ? o.created_at.split('T')[0] : new Date().toISOString().split('T')[0];
    let cogs = 0;
    o.order_items?.forEach((item: any) => {
      const p = Array.isArray(item.products) ? item.products[0] : item.products;
      cogs += ((p?.cost_price || 0) * (item.quantity || 0));
    });
    dailyCOGS[dateStr] = (dailyCOGS[dateStr] || 0) + cogs;
  });

  const marginTrend = allDates.map(d => {
    const rev = dailyRev[d] || 0;
    const cogs = dailyCOGS[d] || 0;
    const exp = dailyExp[d] || 0;
    const dailyGross = rev - cogs;
    const dailyNet = dailyGross - exp;
    return {
      date: new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
      grossMargin: rev > 0 ? (dailyGross / rev) * 100 : 0,
      netMargin: rev > 0 ? (dailyNet / rev) * 100 : 0,
    }
  });


  return {
    totalRevenue,
    totalExpenses,
    grossProfit,
    grossMargin,
    netProfit,
    netMargin,
    revenueVsExpenses,
    expenseBreakdown,
    marginTrend
  };
}

// -----------------------------------------------------------------------------
// 6. End-of-Day (EOD) Settlement & Daily Audit Report
// -----------------------------------------------------------------------------

export type EodReportData = {
  date: string;
  dateFrom: string;
  dateTo: string;
  isRange: boolean;
  prevDate: string;
  prevPeriodLabel: string;
  financials: {
    totalSales: number;
    totalDiscount: number;
    totalCashCollected: number;
    totalOnlineCollected: number;
    totalCollected: number;
    totalDuesCreated: number;
    totalOrdersCount: number;
    directOrdersCount: number;
    bookingOrdersCount: number;
    cancelledOrdersCount: number;
    retailOrdersCount?: number;
    wholesaleOrdersCount?: number;
    retailSales?: number;
    wholesaleSales?: number;
  };
  cashDrawer: {
    cashSales: number;
    onlineSales: number;
    totalCollected: number;
  };
  bookings: {
    totalCount: number;
    totalValue: number;
    totalAdvance: number;
    totalDue: number;
    bookedProducts: {
      productId: number;
      productCode: string;
      name: string;
      category: string;
      sizeOrVariant: string;
      qty: number;
      totalValue: number;
    }[];
  };
  growth: {
    todaySales: number;
    yesterdaySales: number;
    salesGrowthPct: number;
    todayOrders: number;
    yesterdayOrders: number;
    ordersGrowthPct: number;
    todayCollected: number;
    yesterdayCollected: number;
    collectedGrowthPct: number;
  };
  hourlyActivity: {
    hourLabel: string;
    sales: number;
    orders: number;
  }[];
  dailyActivity?: {
    date: string;
    dateLabel: string;
    sales: number;
    orders: number;
  }[];
  orders: {
    id: number;
    orderNo: string;
    orderDate: string;
    timeStr: string;
    status: string;
    fulfillmentStatus: string;
    orderType: string;
    saleType?: string;
    totalAmount: number;
    discount: number;
    paidAmount: number;
    dueAmount: number;
    customerName: string;
    customerPhone: string;
    userName: string;
    payments: {
      id: number;
      paymentMode: string;
      paymentType: string;
      amount: number;
    }[];
    items: {
      id: number;
      productName: string;
      productCode: string;
      variantLabel: string;
      quantity: number;
      sellingPrice: number;
      subtotal: number;
    }[];
  }[];
};

export async function getEodReportData(
  dateFrom?: string,
  dateTo?: string,
  categoryId?: string
): Promise<EodReportData> {
  await verifyNotStaff();
  try {
    await connection();
  } catch {}
  const adminClient = createAdminClient();

  // Defensive handling: support both (dateStr, categoryId) and (dateFrom, dateTo, categoryId)
  if (dateTo && !/^\d{4}-\d{2}-\d{2}$/.test(dateTo) && categoryId === undefined) {
    categoryId = dateTo;
    dateTo = undefined;
  }

  // Target date range in Indian Standard Time (default to today IST)
  const todayIst = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const startDate = (dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) ? dateFrom : todayIst;
  const endDate = (dateTo && /^\d{4}-\d{2}-\d{2}$/.test(dateTo)) ? dateTo : startDate;
  const isRange = startDate !== endDate;

  // Exact UTC timestamps for the full IST calendar day(s) (00:00:00.000 to 23:59:59.999 IST)
  const fromIso = new Date(`${startDate}T00:00:00+05:30`).toISOString();
  const toIso = new Date(`${endDate}T23:59:59.999+05:30`).toISOString();

  // Comparison period calculation
  let prevFromIso: string;
  let prevToIso: string;
  let prevDateStr: string;
  let prevPeriodLabel: string;

  if (!isRange) {
    const targetObj = new Date(`${startDate}T12:00:00+05:30`);
    const prevObj = new Date(targetObj);
    prevObj.setDate(prevObj.getDate() - 1);
    prevDateStr = prevObj.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    prevFromIso = new Date(`${prevDateStr}T00:00:00+05:30`).toISOString();
    prevToIso = new Date(`${prevDateStr}T23:59:59.999+05:30`).toISOString();
    prevPeriodLabel = `Yesterday (${prevDateStr})`;
  } else {
    const startMs = new Date(`${startDate}T12:00:00+05:30`).getTime();
    const endMs = new Date(`${endDate}T12:00:00+05:30`).getTime();
    const dayDiff = Math.max(1, Math.round((endMs - startMs) / (1000 * 60 * 60 * 24)) + 1);

    const prevEndMs = startMs - 24 * 60 * 60 * 1000;
    const prevStartMs = prevEndMs - (dayDiff - 1) * 24 * 60 * 60 * 1000;

    const prevStartDate = new Date(prevStartMs).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    const prevEndDate = new Date(prevEndMs).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

    prevDateStr = `${prevStartDate} to ${prevEndDate}`;
    prevFromIso = new Date(`${prevStartDate}T00:00:00+05:30`).toISOString();
    prevToIso = new Date(`${prevEndDate}T23:59:59.999+05:30`).toISOString();
    prevPeriodLabel = `Previous Period (${prevStartDate} - ${prevEndDate})`;
  }

  // Parallel fetch: Target Period Orders & Previous Period Orders
  const [
    { data: ordersData, error: ordersError },
    { data: prevOrdersData, error: prevOrdersError },
  ] = await Promise.all([
    adminClient
      .from("orders")
      .select(`
        id,
        order_no,
        order_date,
        created_at,
        status,
        fulfillment_status,
        total_amount,
        discount,
        order_type,
        sale_type,
        customer:customers(id, name, phone, email, address),
        user:users(name),
        payments(id, payment_mode, payment_type, amount, payment_date),
        items:order_items(
          id,
          quantity,
          selling_price,
          subtotal,
          variant_index,
          product:products(
            id,
            product_code,
            name,
            category_id,
            base,
            height,
            variants,
            category:categories(name)
          )
        )
      `)
      .gte("created_at", fromIso)
      .lte("created_at", toIso)
      .order("created_at", { ascending: false }),

    adminClient
      .from("orders")
      .select(`
        id, total_amount, status, created_at, payments(amount, payment_mode),
        items:order_items(id, subtotal, product:products(category_id))
      `)
      .gte("created_at", prevFromIso)
      .lte("created_at", prevToIso)
  ]);

  if (ordersError) console.error("Error fetching EOD orders:", ordersError);
  if (prevOrdersError) console.error("Error fetching Prev Period orders:", prevOrdersError);

  const isolatedId = await getIsolatedCategoryId();
  const catId = isolatedId !== null ? isolatedId : (categoryId && categoryId !== "ALL" ? Number(categoryId) : null);

  let rawOrders = ordersData || [];
  let rawPrevOrders = prevOrdersData || [];

  if (catId !== null) {
    rawOrders = rawOrders.filter((o: any) =>
      o.items?.some((item: any) => {
        const prod = Array.isArray(item.product) ? item.product[0] : item.product;
        return prod?.category_id === catId;
      })
    );
    rawPrevOrders = rawPrevOrders.filter((o: any) =>
      o.items?.some((item: any) => {
        const prod = Array.isArray(item.product) ? item.product[0] : item.product;
        return prod?.category_id === catId;
      })
    );
  }

  // 1. Compute Period Financials
  let totalSales = 0;
  let totalDiscount = 0;
  let totalCashCollected = 0;
  let totalOnlineCollected = 0;
  let directOrdersCount = 0;
  let bookingOrdersCount = 0;
  let retailOrdersCount = 0;
  let wholesaleOrdersCount = 0;
  let retailSales = 0;
  let wholesaleSales = 0;
  let pendingOrdersCount = 0;
  let completedOrdersCount = 0;
  let cancelledOrdersCount = 0;

  // Bookings tracking
  let totalBookingsCount = 0;
  let totalBookingsValue = 0;
  let totalBookingsAdvance = 0;
  let totalBookingsDue = 0;
  const bookedProductMap = new Map<string, {
    productId: number;
    productCode: string;
    name: string;
    category: string;
    sizeOrVariant: string;
    qty: number;
    totalValue: number;
  }>();

  // Hourly buckets (08:00 - 22:00)
  const hourlySalesMap: Record<number, { sales: number; orders: number }> = {};
  for (let h = 8; h <= 22; h++) {
    hourlySalesMap[h] = { sales: 0, orders: 0 };
  }

  // Daily buckets for date range
  const dailyActivityMap: Record<string, { dateLabel: string; sales: number; orders: number }> = {};
  if (isRange) {
    const curDate = new Date(`${startDate}T12:00:00+05:30`);
    const finalDate = new Date(`${endDate}T12:00:00+05:30`);
    while (curDate <= finalDate) {
      const dStr = curDate.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
      const dLabel = curDate.toLocaleDateString("en-IN", {
        timeZone: "Asia/Kolkata",
        day: "numeric",
        month: "short",
      });
      dailyActivityMap[dStr] = { dateLabel: dLabel, sales: 0, orders: 0 };
      curDate.setDate(curDate.getDate() + 1);
    }
  }

  // Format orders list
  const formattedOrders = rawOrders.map((o: any) => {
    const isCancelled = o.status === "CANCELLED";
    const orderTotal = Number(o.total_amount) || 0;
    const orderDiscount = Number(o.discount) || 0;

    let orderPaid = 0;
    let orderCash = 0;
    let orderOnline = 0;

    const paymentsList = (o.payments || []).map((p: any) => {
      const amt = Number(p.amount) || 0;
      orderPaid += amt;
      if (p.payment_mode === "CASH") orderCash += amt;
      else if (p.payment_mode === "ONLINE") orderOnline += amt;

      return {
        id: p.id,
        paymentMode: p.payment_mode || "CASH",
        paymentType: p.payment_type || "FULL",
        amount: amt,
      };
    });

    const isBooking =
      o.order_type === "BOOKING" ||
      o.status === "PENDING" ||
      o.payments?.some((p: any) => p.payment_type === "ADVANCE");
    const isWholesale = (o.sale_type || 'RETAIL') === 'WHOLESALE';
    const orderDue = isCancelled ? 0 : Math.max(0, orderTotal - orderPaid);

    if (isCancelled) {
      cancelledOrdersCount++;
    } else {
      totalSales += orderTotal;
      totalDiscount += orderDiscount;
      totalCashCollected += orderCash;
      totalOnlineCollected += orderOnline;

      if (isWholesale) {
        wholesaleOrdersCount++;
        wholesaleSales += orderTotal;
      } else {
        retailOrdersCount++;
        retailSales += orderTotal;
      }

      if (isBooking) {
        bookingOrdersCount++;
        totalBookingsCount++;
        totalBookingsValue += orderTotal;
        totalBookingsAdvance += orderPaid;
        totalBookingsDue += orderDue;
      } else {
        directOrdersCount++;
      }

      if (o.status === "PENDING") pendingOrdersCount++;
      else if (o.status === "COMPLETED") completedOrdersCount++;
    }

    // Hourly aggregation & Daily aggregation
    if (!isCancelled && o.created_at) {
      try {
        const orderDateObj = new Date(o.created_at);
        const istHourStr = orderDateObj.toLocaleString("en-US", {
          timeZone: "Asia/Kolkata",
          hour: "numeric",
          hour12: false,
        });
        const orderHour = parseInt(istHourStr, 10);
        if (!isNaN(orderHour)) {
          if (!hourlySalesMap[orderHour]) {
            hourlySalesMap[orderHour] = { sales: 0, orders: 0 };
          }
          hourlySalesMap[orderHour].sales += orderTotal;
          hourlySalesMap[orderHour].orders += 1;
        }

        if (isRange) {
          const orderDayStr = orderDateObj.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
          if (dailyActivityMap[orderDayStr]) {
            dailyActivityMap[orderDayStr].sales += orderTotal;
            dailyActivityMap[orderDayStr].orders += 1;
          }
        }
      } catch (err) {
        console.error("Error calculating IST timestamp for order:", err);
      }
    }

    // Process line items
    const itemsList = (o.items || []).map((item: any) => {
      const prod = Array.isArray(item.product) ? item.product[0] : item.product;
      const categoryName = Array.isArray(prod?.category)
        ? prod.category[0]?.name
        : prod?.category?.name || "-";

      let variantLabel = "-";
      if (item.variant_index != null && prod?.variants && (prod.variants as any[])[item.variant_index]) {
        variantLabel = (prod.variants as any[])[item.variant_index].label;
      } else if (prod?.height) {
        variantLabel = prod.base ? `H-${prod.height} B-${prod.base}` : `H-${prod.height}`;
      }

      const itemQty = Number(item.quantity) || 0;
      const itemSubtotal = Number(item.subtotal) || 0;

      // If this order is a booking and not cancelled, add to booked products summary
      if (isBooking && !isCancelled && prod) {
        const prodKey = `${prod.id}-${item.variant_index ?? "base"}`;
        if (!bookedProductMap.has(prodKey)) {
          bookedProductMap.set(prodKey, {
            productId: prod.id,
            productCode: prod.product_code || "",
            name: prod.name || "Unknown",
            category: categoryName,
            sizeOrVariant: variantLabel,
            qty: 0,
            totalValue: 0,
          });
        }
        const bSummary = bookedProductMap.get(prodKey)!;
        bSummary.qty += itemQty;
        bSummary.totalValue += itemSubtotal;
      }

      return {
        id: item.id,
        productName: prod?.name || "Product",
        productCode: prod?.product_code || "",
        variantLabel,
        quantity: itemQty,
        sellingPrice: Number(item.selling_price) || 0,
        subtotal: itemSubtotal,
      };
    });

    const timeStr = o.created_at
      ? new Date(o.created_at).toLocaleTimeString("en-IN", {
          timeZone: "Asia/Kolkata",
          hour: "2-digit",
          minute: "2-digit",
          hour12: true,
        })
      : "-";

    const customerObj = Array.isArray(o.customer) ? o.customer[0] : o.customer;
    const userObj = Array.isArray(o.user) ? o.user[0] : o.user;

    return {
      id: o.id,
      orderNo: o.order_no,
      orderDate: o.order_date,
      timeStr,
      status: o.status,
      fulfillmentStatus: o.fulfillment_status || "UNFULFILLED",
      orderType: o.order_type || (isBooking ? "BOOKING" : "PURCHASE"),
      saleType: o.sale_type || "RETAIL",
      totalAmount: orderTotal,
      discount: orderDiscount,
      paidAmount: orderPaid,
      dueAmount: orderDue,
      customerName: customerObj?.name || "Walk-in Customer",
      customerPhone: customerObj?.phone || "-",
      userName: userObj?.name || "Staff",
      payments: paymentsList,
      items: itemsList,
    };
  });

  // 2. Compute Settlement Collections
  const totalCollected = totalCashCollected + totalOnlineCollected;
  const totalDuesCreated = Math.max(0, totalSales - totalCollected);

  // 3. Compute Previous Period Comparison for Growth
  let yesterdaySales = 0;
  let yesterdayCollected = 0;
  let yesterdayOrdersCount = 0;

  rawPrevOrders.forEach((o: any) => {
    if (o.status !== "CANCELLED") {
      const orderTotal = catId !== null
        ? (o.items || [])
            .filter((item: any) => {
              const prod = Array.isArray(item.product) ? item.product[0] : item.product;
              return prod?.category_id === catId;
            })
            .reduce((sum: number, it: any) => sum + (Number(it.subtotal) || 0), 0)
        : (Number(o.total_amount) || 0);

      yesterdaySales += orderTotal;
      yesterdayOrdersCount++;
      (o.payments || []).forEach((p: any) => {
        yesterdayCollected += Number(p.amount) || 0;
      });
    }
  });

  const salesGrowthPct =
    yesterdaySales > 0
      ? ((totalSales - yesterdaySales) / yesterdaySales) * 100
      : totalSales > 0
      ? 100
      : 0;

  const ordersGrowthPct =
    yesterdayOrdersCount > 0
      ? ((rawOrders.length - yesterdayOrdersCount) / yesterdayOrdersCount) * 100
      : rawOrders.length > 0
      ? 100
      : 0;

  const collectedGrowthPct =
    yesterdayCollected > 0
      ? ((totalCollected - yesterdayCollected) / yesterdayCollected) * 100
      : totalCollected > 0
      ? 100
      : 0;

  // 4. Hourly Activity Array (Ordered Chronologically)
  const hourlyActivity = Object.keys(hourlySalesMap)
    .map(Number)
    .sort((a, b) => a - b)
    .map((hNum) => {
      const label =
        hNum === 0
          ? "12 AM"
          : hNum < 12
          ? `${hNum} AM`
          : hNum === 12
          ? "12 PM"
          : `${hNum - 12} PM`;

      return {
        hourLabel: label,
        sales: hourlySalesMap[hNum].sales,
        orders: hourlySalesMap[hNum].orders,
      };
    });

  // 5. Daily Activity Array (if Date Range)
  const dailyActivity = isRange
    ? Object.keys(dailyActivityMap).map((dKey) => ({
        date: dKey,
        dateLabel: dailyActivityMap[dKey].dateLabel,
        sales: dailyActivityMap[dKey].sales,
        orders: dailyActivityMap[dKey].orders,
      }))
    : undefined;

  return {
    date: startDate,
    dateFrom: startDate,
    dateTo: endDate,
    isRange,
    prevDate: prevDateStr,
    prevPeriodLabel,
    financials: {
      totalSales,
      totalDiscount,
      totalCashCollected,
      totalOnlineCollected,
      totalCollected,
      totalDuesCreated,
      totalOrdersCount: rawOrders.length,
      directOrdersCount,
      bookingOrdersCount,
      cancelledOrdersCount,
      retailOrdersCount,
      wholesaleOrdersCount,
      retailSales,
      wholesaleSales,
    },
    cashDrawer: {
      cashSales: totalCashCollected,
      onlineSales: totalOnlineCollected,
      totalCollected,
    },
    bookings: {
      totalCount: totalBookingsCount,
      totalValue: totalBookingsValue,
      totalAdvance: totalBookingsAdvance,
      totalDue: totalBookingsDue,
      bookedProducts: Array.from(bookedProductMap.values()).sort(
        (a, b) => b.qty - a.qty
      ),
    },
    growth: {
      todaySales: totalSales,
      yesterdaySales,
      salesGrowthPct,
      todayOrders: rawOrders.length,
      yesterdayOrders: yesterdayOrdersCount,
      ordersGrowthPct,
      todayCollected: totalCollected,
      yesterdayCollected,
      collectedGrowthPct,
    },
    hourlyActivity,
    dailyActivity,
    orders: formattedOrders,
  };
}

