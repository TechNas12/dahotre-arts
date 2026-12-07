"use server";

import { connection } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { searchIndex } from "@/lib/opensearch";
import { Order } from "./orders";
import { getIsolatedCategoryId } from "@/lib/categoryIsolation";

async function getIsolatedBookingOrderIds(adminClient: any, isolatedId: number | null): Promise<number[] | null> {
  if (!isolatedId) return null;
  const { data: catProds } = await adminClient
    .from("products")
    .select("id")
    .eq("category_id", isolatedId);

  const prodIds = (catProds || []).map((p: any) => p.id);
  if (prodIds.length === 0) return [];

  const { data: catItems } = await adminClient
    .from("order_items")
    .select("order_id")
    .in("product_id", prodIds);

  return Array.from(new Set((catItems || []).map((oi: any) => oi.order_id)));
}

// ─── Types ────────────────────────────────────────────────────────────────────

export type BookedProductSummary = {
  productId: number;
  variantIndex: number | null;
  productCode: string;
  name: string;
  category: string;
  sizeOrVariant: string;
  totalBookedQty: number;
  totalValue: number;
  totalPaid: number;
  totalDue: number;
  photoUrl?: string | null;
  photoUrls?: string[] | null;
  orders: {
    orderId: number;
    orderNo: string;
    customerName: string;
    qty: number;
    status: string;
    fulfillmentStatus: string;
  }[];
};

export type BookingsKpiSummary = {
  totalBookings: number;
  pendingCount: number;
  completedCount: number;
  cancelledCount: number;
  totalValue: number;
  totalPaid: number;
  totalDue: number;
};

// ─── RPC: KPI Summary ─────────────────────────────────────────────────────────
// Calls get_bookings_kpi_summary() Postgres function.
// Returns aggregated counts and financial totals for the KPI bar.

export async function getBookingsKpiSummary(): Promise<BookingsKpiSummary> {
  // Opt out of Next.js Data Cache — always fetch fresh data from Supabase
  try {
    await connection();
  } catch {}
  const adminClient = createAdminClient();
  const isolatedId = await getIsolatedCategoryId();

  if (isolatedId) {
    const isolatedOrderIds = await getIsolatedBookingOrderIds(adminClient, isolatedId);
    if (!isolatedOrderIds || isolatedOrderIds.length === 0) {
      return {
        totalBookings: 0,
        pendingCount: 0,
        completedCount: 0,
        cancelledCount: 0,
        totalValue: 0,
        totalPaid: 0,
        totalDue: 0,
      };
    }

    const allBookings = await fetchCompleteBookingsList(adminClient, {
      matchedIds: isolatedOrderIds,
    });

    const { count: cancelledCount } = await adminClient
      .from("orders")
      .select("id", { count: "exact", head: true })
      .in("id", isolatedOrderIds)
      .eq("status", "CANCELLED")
      .neq("sale_type", "WHOLESALE");

    const { data: catProds } = await adminClient
      .from("products")
      .select("id")
      .eq("category_id", isolatedId);
    const catProdSet = new Set((catProds || []).map((p: any) => p.id));

    let totalValue = 0;
    let totalPaid = 0;
    let pendingCount = 0;
    let completedCount = 0;

    allBookings.forEach((b) => {
      const orderItemsSubtotal = (b.items || [])
        .filter((it: any) => catProdSet.has(it.product?.id || it.product_id))
        .reduce((sum: number, it: any) => sum + (Number(it.subtotal) || 0), 0);

      const val = orderItemsSubtotal > 0 ? orderItemsSubtotal : (b.total_amount || 0);
      totalValue += val;

      const paid = (b.payments || []).reduce((sum: number, p: any) => sum + (Number(p.amount) || 0), 0);
      totalPaid += paid;

      if (b.status === "PENDING") pendingCount++;
      else if (b.status === "COMPLETED") completedCount++;
    });

    const totalDue = Math.max(0, totalValue - totalPaid);

    return {
      totalBookings: allBookings.length,
      pendingCount,
      completedCount,
      cancelledCount: cancelledCount || 0,
      totalValue,
      totalPaid,
      totalDue,
    };
  }

  const { data, error } = await adminClient.rpc("get_bookings_kpi_summary");

  if (error || !data) {
    console.error("RPC get_bookings_kpi_summary error:", error);
    return {
      totalBookings: 0,
      pendingCount: 0,
      completedCount: 0,
      cancelledCount: 0,
      totalValue: 0,
      totalPaid: 0,
      totalDue: 0,
    };
  }

  // RPC returns a JSON object — map camelCase or snake_case keys safely
  const d = data as any;
  return {
    totalBookings: Number(d.totalBookings ?? d.total_bookings ?? 0),
    pendingCount: Number(d.pendingCount ?? d.pending_count ?? 0),
    completedCount: Number(d.completedCount ?? d.completed_count ?? 0),
    cancelledCount: Number(d.cancelledCount ?? d.cancelled_count ?? 0),
    totalValue: Number(d.totalValue ?? d.total_value ?? 0),
    totalPaid: Number(d.totalPaid ?? d.total_paid ?? 0),
    totalDue: Number(d.totalDue ?? d.total_due ?? 0),
  };
}

// ─── RPC: Product Summary ─────────────────────────────────────────────────────
// Calls get_booked_products_summary() Postgres function.

export async function listBookedProducts(): Promise<BookedProductSummary[]> {
  // Opt out of Next.js Data Cache — always fetch fresh data from Supabase
  try {
    await connection();
  } catch {}
  const adminClient = createAdminClient();
  const isolatedId = await getIsolatedCategoryId();

  const { data, error } = await adminClient.rpc("get_booked_products_summary");

  if (error || !data) {
    console.error("RPC get_booked_products_summary error:", error);
    return [];
  }

  // RPC returns a JSON array — map both camelCase and snake_case safely
  let rows = (Array.isArray(data) ? data : []) as any[];

  // If category isolation is active, filter rows to only products in the isolated category
  if (isolatedId) {
    const { data: catProds } = await adminClient
      .from("products")
      .select("id")
      .eq("category_id", isolatedId);
    const catProdSet = new Set((catProds || []).map((p: any) => p.id));
    rows = rows.filter((r: any) => catProdSet.has(Number(r.productId ?? r.product_id)));
  }

  // Collect unique productIds to fetch product photo_urls in batch
  const productIds = Array.from(
    new Set(
      rows
        .map((r: any) => Number(r.productId ?? r.product_id))
        .filter((id: number) => !isNaN(id) && id > 0)
    )
  );

  const photoMap = new Map<number, string[]>();
  if (productIds.length > 0) {
    const { data: prods } = await adminClient
      .from("products")
      .select("id, photo_urls")
      .in("id", productIds);

    if (prods) {
      prods.forEach((p: any) => {
        if (p.id && Array.isArray(p.photo_urls)) {
          photoMap.set(p.id, p.photo_urls);
        }
      });
    }
  }

  return rows.map((row: any) => {
    const pid = Number(row.productId ?? row.product_id);
    const photos = photoMap.get(pid) || [];
    const photoUrl = photos.length > 0 ? photos[0] : null;

    return {
      productId: pid,
      variantIndex: row.variantIndex !== undefined ? row.variantIndex : (row.variant_index !== undefined ? row.variant_index : null),
      productCode: row.productCode ?? row.product_code ?? "",
      name: row.name ?? row.product_name ?? "Unknown",
      category: row.categoryName ?? row.category_name ?? row.category ?? "-",
      sizeOrVariant: row.sizeOrVariant ?? row.size_or_variant ?? "-",
      totalBookedQty: Number(row.totalBookedQty ?? row.total_booked_qty ?? 0),
      totalValue: Number(row.totalBookingValue ?? row.total_booking_value ?? row.totalValue ?? row.total_value ?? 0),
      totalPaid: Number(row.totalPaidValue ?? row.total_paid_value ?? row.totalPaid ?? row.total_paid ?? 0),
      totalDue: Number(row.totalDueValue ?? row.total_due_value ?? row.totalDue ?? row.total_due ?? 0),
      photoUrl,
      photoUrls: photos,
      orders: ((row.orders as any[]) ?? []).map((o: any) => ({
        orderId: Number(o.orderId ?? o.order_id),
        orderNo: o.orderNo ?? o.order_no ?? "",
        customerName: o.customerName ?? o.customer_name ?? "Unknown",
        qty: Number(o.quantity ?? o.qty ?? 0),
        status: o.status ?? "",
        fulfillmentStatus: o.fulfillmentStatus ?? o.fulfillment_status ?? "",
      })),
    };
  });
}

// ─── Robust Search Bookings Helper ────────────────────────────────────────────

async function resolveBookingSearchIds(adminClient: any, searchStr: string): Promise<number[] | null> {
  const trimmed = searchStr.trim();
  if (!trimmed) return null;

  const safeSearchStr = trimmed
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/%/g, '\\%')
    .replace(/_/g, '\\_');

  const cleanAmountStr = trimmed.replace(/[₹,\s]/g, '').trim();
  const numVal = cleanAmountStr !== "" && !isNaN(Number(cleanAmountStr)) ? Number(cleanAmountStr) : null;

  // Run OpenSearch search and primary DB search concurrently in parallel
  const [searchResult, [ordersByNo, matchingCusts, matchingProds, matchingCategories, matchingUsers]] = await Promise.all([
    searchIndex("orders", trimmed, [
      "order_no",
      "notes",
      "customer_name",
      "customer_phone",
      "customer_email",
      "customer_address",
      "staff_name",
      "product_names",
      "product_codes",
      "category_names",
      "variant_labels",
      "payment_modes",
      "amounts",
      "search_text",
    ]),
    Promise.all([
      adminClient.from("orders").select("id").or(`order_no.ilike.%${safeSearchStr}%,notes.ilike.%${safeSearchStr}%,sale_type.ilike.%${safeSearchStr}%`),
      adminClient.from("customers").select("id").or(`name.ilike.%${safeSearchStr}%,phone.ilike.%${safeSearchStr}%,email.ilike.%${safeSearchStr}%,address.ilike.%${safeSearchStr}%`),
      adminClient.from("products").select("id").or(`name.ilike.%${safeSearchStr}%,product_code.ilike.%${safeSearchStr}%`),
      adminClient.from("categories").select("id").ilike("name", `%${safeSearchStr}%`),
      adminClient.from("users").select("id").ilike("name", `%${safeSearchStr}%`),
    ])
  ]);

  const allMatchedIds = new Set<number>();

  // 1. Add OpenSearch hits if any
  if (searchResult !== null && searchResult.ids.length > 0) {
    searchResult.ids.forEach((id: number) => allMatchedIds.add(id));
  }

  // 2. Add direct DB hits
  (ordersByNo.data || []).forEach((o: any) => allMatchedIds.add(o.id));

  const custIds = (matchingCusts.data || []).map((c: any) => c.id);
  const prodIds = (matchingProds.data || []).map((p: any) => p.id);
  const catIds = (matchingCategories.data || []).map((cat: any) => cat.id);
  const userIds = (matchingUsers.data || []).map((u: any) => u.id);

  const subQueries: PromiseLike<any>[] = [];
  if (custIds.length > 0) {
    subQueries.push(adminClient.from("orders").select("id").in("customer_id", custIds));
  }
  if (prodIds.length > 0) {
    subQueries.push(adminClient.from("order_items").select("order_id").in("product_id", prodIds));
  }
  if (catIds.length > 0) {
    const { data: prodsInCats } = await adminClient.from("products").select("id").in("category_id", catIds);
    const catProdIds = (prodsInCats || []).map((p: any) => p.id);
    if (catProdIds.length > 0) {
      subQueries.push(adminClient.from("order_items").select("order_id").in("product_id", catProdIds));
    }
  }
  if (userIds.length > 0) {
    subQueries.push(adminClient.from("orders").select("id").in("user_id", userIds));
  }
  if (numVal !== null) {
    subQueries.push(adminClient.from("orders").select("id").or(`total_amount.eq.${numVal},discount.eq.${numVal}`));
    subQueries.push(adminClient.from("payments").select("order_id").eq("amount", numVal));
    subQueries.push(adminClient.from("order_items").select("order_id").or(`selling_price.eq.${numVal},subtotal.eq.${numVal}`));
  }

  if (subQueries.length > 0) {
    const subResults = await Promise.all(subQueries);
    subResults.forEach((res) => {
      (res.data || []).forEach((item: any) => {
        if (item.id) allMatchedIds.add(item.id);
        if (item.order_id) allMatchedIds.add(item.order_id);
      });
    });
  }

  return Array.from(allMatchedIds);
}

// ─── Prefix Search Helper for Bookings ────────────────────────────────────────

async function resolveBookingPrefixOrderIds(adminClient: any, prefix: string): Promise<number[]> {
  const cleanPrefix = prefix.trim().toUpperCase();
  if (!cleanPrefix) return [];

  const orderIdSet = new Set<number>();

  // 1. Find products whose product_code starts with cleanPrefix
  const { data: prefixProds, error: prodErr } = await adminClient
    .from("products")
    .select("id")
    .ilike("product_code", `${cleanPrefix}%`);

  if (!prodErr && prefixProds && prefixProds.length > 0) {
    const prodIds = prefixProds.map((p: any) => p.id);
    const CHUNK = 500;
    for (let i = 0; i < prodIds.length; i += CHUNK) {
      const chunkIds = prodIds.slice(i, i + CHUNK);
      const { data: matchingOrderItems } = await adminClient
        .from("order_items")
        .select("order_id")
        .in("product_id", chunkIds);

      if (matchingOrderItems) {
        matchingOrderItems.forEach((oi: any) => {
          if (oi.order_id) orderIdSet.add(oi.order_id);
        });
      }
    }
  }

  // 2. Also check if order_no directly starts with the prefix
  const { data: ordersWithPrefixNo } = await adminClient
    .from("orders")
    .select("id")
    .ilike("order_no", `${cleanPrefix}%`);

  if (ordersWithPrefixNo) {
    ordersWithPrefixNo.forEach((o: any) => {
      if (o.id) orderIdSet.add(o.id);
    });
  }

  return Array.from(orderIdSet);
}

// ─── RPC: Search / Paginated Bookings List ────────────────────────────────────

export async function searchBookingsAction(params: {
  search?: string;
  prefix?: string;
  page: number;
  pageSize: number;
  status?: string;
  fulfillment?: string;
  dateFrom?: string;
  dateTo?: string;
  paymentMode?: string;
}): Promise<{ data: Order[]; totalCount: number }> {
  // Opt out of Next.js Data Cache — always fetch fresh data from Supabase
  try {
    await connection();
  } catch {}
  const adminClient = createAdminClient();

  const page = Math.max(1, Math.floor(params.page || 1));
  const pageSize = Math.min(100, Math.max(1, Math.floor(params.pageSize || 25)));
  const offset = (page - 1) * pageSize;

  const searchStr = (params.search || "").trim();
  const prefixStr = (params.prefix || "").trim().toUpperCase();

  const isolatedId = await getIsolatedCategoryId();
  const isolatedOrderIds = await getIsolatedBookingOrderIds(adminClient, isolatedId);

  if (isolatedOrderIds !== null && isolatedOrderIds.length === 0) {
    return { data: [], totalCount: 0 };
  }

  // ── Robust Search & Prefix Filter Path ──
  if (searchStr || prefixStr) {
    let matchedIds: number[] | null = null;

    if (searchStr) {
      matchedIds = await resolveBookingSearchIds(adminClient, searchStr);
      if (matchedIds !== null && matchedIds.length === 0) {
        return { data: [], totalCount: 0 };
      }
    }

    if (prefixStr) {
      const prefixOrderIds = await resolveBookingPrefixOrderIds(adminClient, prefixStr);
      if (prefixOrderIds.length === 0) {
        return { data: [], totalCount: 0 };
      }

      if (matchedIds === null) {
        matchedIds = prefixOrderIds;
      } else {
        const prefixSet = new Set(prefixOrderIds);
        matchedIds = matchedIds.filter((id) => prefixSet.has(id));
        if (matchedIds.length === 0) {
          return { data: [], totalCount: 0 };
        }
      }
    }

    if (isolatedOrderIds !== null) {
      const isoSet = new Set(isolatedOrderIds);
      if (matchedIds === null) {
        matchedIds = isolatedOrderIds;
      } else {
        matchedIds = matchedIds.filter((id) => isoSet.has(id));
      }
      if (matchedIds.length === 0) {
        return { data: [], totalCount: 0 };
      }
    }

    if (matchedIds !== null) {
      const lookupRes = await queryAndFilterMatchedBookings(adminClient, matchedIds, params);
      if (lookupRes.error) {
        return { data: [], totalCount: 0 };
      }

      const totalCount = lookupRes.data.length;
      const paged = lookupRes.data.slice(offset, offset + pageSize);

      return { data: paged, totalCount };
    }
  }

  // If no search query or prefix, but category isolation is active:
  if (isolatedOrderIds !== null) {
    const lookupRes = await queryAndFilterMatchedBookings(adminClient, isolatedOrderIds, params);
    if (lookupRes.error) {
      return { data: [], totalCount: 0 };
    }

    const totalCount = lookupRes.data.length;
    const paged = lookupRes.data.slice(offset, offset + pageSize);

    return { data: paged, totalCount };
  }

  // ── Standard path when no search query or prefix: call search_bookings RPC ──
  const { data, error } = await adminClient.rpc("search_bookings", {
    p_search:       null,
    p_status:       params.status || "ALL",
    p_fulfillment:  params.fulfillment || "ALL",
    p_payment_mode: params.paymentMode || "ALL",
    p_date_from:    params.dateFrom || null,
    p_date_to:      params.dateTo || null,
    p_limit:        pageSize,
    p_offset:       offset,
  });

  if (error || !data) {
    console.error("RPC search_bookings error:", error);
    return { data: [], totalCount: 0 };
  }

  const result = data as { data: any[]; total_count: number };
  const rawOrders = (result.data || []) as unknown as Order[];

  // Defensive filter: Ensure completed & fully paid orders never appear in active bookings,
  // and wholesale orders NEVER appear in bookings
  const filteredData = rawOrders.filter((order) => {
    if (order.sale_type === "WHOLESALE") return false;
    const totalPaid = order.payments?.reduce((acc: number, p: any) => acc + Number(p.amount), 0) || 0;
    const isCompletedAndPaid = order.status === "COMPLETED" && totalPaid >= (order.total_amount || 0);
    return !isCompletedAndPaid;
  });

  // Batch fetch photo_urls for all products in filteredData if missing
  const missingPhotoProdIds = new Set<number>();
  filteredData.forEach((order) => {
    order.items?.forEach((it) => {
      if (it.product && (!it.product.photo_urls || it.product.photo_urls.length === 0)) {
        missingPhotoProdIds.add(it.product.id);
      }
    });
  });

  if (missingPhotoProdIds.size > 0) {
    const { data: prodsWithPhotos } = await adminClient
      .from("products")
      .select("id, photo_urls")
      .in("id", Array.from(missingPhotoProdIds));

    if (prodsWithPhotos) {
      const photoMap = new Map<number, string[]>();
      prodsWithPhotos.forEach((p: any) => {
        if (p.id && Array.isArray(p.photo_urls)) {
          photoMap.set(p.id, p.photo_urls);
        }
      });
      filteredData.forEach((order) => {
        order.items?.forEach((it) => {
          if (it.product && photoMap.has(it.product.id)) {
            it.product.photo_urls = photoMap.get(it.product.id);
          }
        });
      });
    }
  }

  return {
    data: filteredData,
    totalCount: Number(result.total_count ?? filteredData.length),
  };
}

// Helper to fetch complete unconstrained list of bookings with chunking (bypassing PostgREST 1000-row & RPC limits)
async function fetchCompleteBookingsList(
  adminClient: any,
  params: {
    matchedIds?: number[] | null;
    status?: string;
    fulfillment?: string;
    dateFrom?: string;
    dateTo?: string;
    paymentMode?: string;
  }
): Promise<Order[]> {
  const CHUNK_SIZE = 1000;
  let allRawOrders: any[] = [];
  let from = 0;
  let hasMore = true;

  // When matchedIds is provided (from search), if it's empty, return immediately
  if (params.matchedIds !== undefined && params.matchedIds !== null && params.matchedIds.length === 0) {
    return [];
  }

  while (hasMore) {
    let query = adminClient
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
        notes,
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
            id, product_code, name, base, height, variants, photo_urls,
            category:categories(name)
          )
        )
      `)
      .order("order_date", { ascending: false })
      .order("id", { ascending: false })
      .range(from, from + CHUNK_SIZE - 1);

    if (params.matchedIds && params.matchedIds.length > 0) {
      query = query.in("id", params.matchedIds);
    }

    if (params.status && params.status !== "ALL") {
      query = query.eq("status", params.status);
    }

    if (params.fulfillment && params.fulfillment !== "ALL") {
      query = query.eq("fulfillment_status", params.fulfillment);
    }

    // Wholesale orders should never appear in bookings
    query = query.neq("sale_type", "WHOLESALE");

    if (params.dateFrom) {
      query = query.gte("order_date", `${params.dateFrom}T00:00:00.000`);
    }

    if (params.dateTo) {
      query = query.lte("order_date", `${params.dateTo}T23:59:59.999`);
    }

    const { data, error } = await query;

    if (error) {
      console.error("fetchCompleteBookingsList query error:", error);
      throw new Error(error.message || "Failed to fetch bookings list");
    }

    if (!data || data.length === 0) {
      break;
    }

    allRawOrders = allRawOrders.concat(data);

    if (data.length < CHUNK_SIZE) {
      hasMore = false;
    } else {
      from += CHUNK_SIZE;
    }
  }

  // Filter for active bookings qualification:
  // (order_type = 'BOOKING' OR status = 'PENDING' OR has advance payment)
  // Wholesale orders are NEVER included in bookings
  // AND NOT (status = 'COMPLETED' AND totalPaid >= total_amount)
  const qualifiedOrders = (allRawOrders as (Order & { order_type?: string })[]).filter((order) => {
    if (order.sale_type === "WHOLESALE") return false;

    const isBooking =
      order.order_type === "BOOKING" ||
      order.status === "PENDING" ||
      order.payments?.some((p: any) => p.payment_type === "ADVANCE");
    const totalPaid = order.payments?.reduce((acc: number, p: any) => acc + Number(p.amount), 0) || 0;
    const isCompletedAndPaid = order.status === "COMPLETED" && totalPaid >= (order.total_amount || 0);

    return isBooking && !isCompletedAndPaid;
  });

  // Filter paymentMode if specified
  if (params.paymentMode && params.paymentMode !== "ALL") {
    return qualifiedOrders.filter((order) =>
      order.payments?.some((p) => p.payment_mode === params.paymentMode)
    ) as Order[];
  }

  return qualifiedOrders as Order[];
}

// Helper to query matched order IDs with full joins and apply booking qualifications/filters
async function queryAndFilterMatchedBookings(
  adminClient: any,
  matchedIds: number[],
  params: {
    dateFrom?: string;
    dateTo?: string;
    status?: string;
    fulfillment?: string;
    paymentMode?: string;
  }
): Promise<{ data: Order[]; error?: string }> {
  try {
    const data = await fetchCompleteBookingsList(adminClient, {
      ...params,
      matchedIds,
    });
    return { data };
  } catch (err: any) {
    console.error("Booking search lookup error:", err);
    return { data: [], error: err?.message || "Booking search lookup failed" };
  }
}

// ─── Print Action: Fetch all bookings matching criteria ───────────────────────

export type FetchBookingsForPrintResult = {
  orders: Order[];
  error?: string;
};

export async function fetchBookingsForPrintAction(params: {
  search?: string;
  prefix?: string;
  status?: string;
  fulfillment?: string;
  dateFrom?: string;
  dateTo?: string;
  paymentMode?: string;
}): Promise<FetchBookingsForPrintResult> {
  try {
    await connection();
  } catch {}
  const adminClient = createAdminClient();
  const searchStr = (params.search || "").trim();
  const prefixStr = (params.prefix || "").trim().toUpperCase();

  try {
    let matchedIds: number[] | null = null;

    // If search query is provided, resolve matched IDs
    if (searchStr) {
      matchedIds = await resolveBookingSearchIds(adminClient, searchStr);
      if (!matchedIds || matchedIds.length === 0) {
        return { orders: [] };
      }
    }

    // If prefix is provided, resolve matched IDs
    if (prefixStr) {
      const prefixOrderIds = await resolveBookingPrefixOrderIds(adminClient, prefixStr);
      if (prefixOrderIds.length === 0) {
        return { orders: [] };
      }

      if (matchedIds === null) {
        matchedIds = prefixOrderIds;
      } else {
        const prefixSet = new Set(prefixOrderIds);
        matchedIds = matchedIds.filter((id) => prefixSet.has(id));
        if (matchedIds.length === 0) {
          return { orders: [] };
        }
      }
    }

    const isolatedId = await getIsolatedCategoryId();
    const isolatedOrderIds = await getIsolatedBookingOrderIds(adminClient, isolatedId);

    if (isolatedOrderIds !== null && isolatedOrderIds.length === 0) {
      return { orders: [] };
    }

    if (isolatedOrderIds !== null) {
      const isoSet = new Set(isolatedOrderIds);
      if (matchedIds === null) {
        matchedIds = isolatedOrderIds;
      } else {
        matchedIds = matchedIds.filter((id) => isoSet.has(id));
      }
      if (matchedIds.length === 0) {
        return { orders: [] };
      }
    }

    // Fetch the complete bookings list without any 100-record or arbitrary limit
    const orders = await fetchCompleteBookingsList(adminClient, {
      ...params,
      matchedIds,
    });

    return { orders };
  } catch (error: any) {
    console.error("fetchBookingsForPrintAction error:", error);
    return { orders: [], error: error?.message || "Failed to load bookings for print" };
  }
}

