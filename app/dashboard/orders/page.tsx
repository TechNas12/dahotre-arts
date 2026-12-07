export const dynamic = 'force-dynamic';

import { Suspense } from "react";
import { listOrders } from "@/app/actions/orders";
import { listProducts } from "@/app/actions/products";
import { getIsolatedCategory } from "@/lib/categoryIsolation";
import { parsePaginationParams } from "@/lib/paginationHelper";
import OrdersTable from "./OrdersTable";

async function OrdersData({ searchParams }: { searchParams: { [key: string]: string | undefined } }) {
  const { page, pageSize } = parsePaginationParams(searchParams);
  const search = searchParams.search || '';
  const status = searchParams.status || 'ALL';
  const fulfillment = searchParams.fulfillment || 'ALL';
  const dateFrom = searchParams.dateFrom;
  const dateTo = searchParams.dateTo;

  const [{ data, totalCount }, { data: products }, isolation] = await Promise.all([
    listOrders({
      page,
      pageSize,
      search,
      status,
      fulfillment,
      dateFrom,
      dateTo
    }),
    listProducts({ limit: 1000 }),
    getIsolatedCategory(),
  ]);

  return (
    <OrdersTable 
      initialOrders={data} 
      totalCount={totalCount}
      initialPage={page}
      initialPageSize={pageSize}
      initialSearch={search}
      initialStatus={status}
      initialFulfillment={fulfillment}
      initialDateFrom={dateFrom}
      initialDateTo={dateTo}
      products={products}
      isolatedCategory={isolation.isolatedCategoryId ? isolation : null}
    />
  );
}

export default async function OrdersPage(props: { searchParams: Promise<{ [key: string]: string | undefined }> }) {
  const searchParams = await props.searchParams;
  // Use a stringified key of searchParams so Suspense re-triggers when params change
  const suspenseKey = JSON.stringify(searchParams);

  return (
    <div className="space-y-6 animate-[fadeInUp_0.4s_ease-out_forwards]">
      <div>
        <h1 className="text-3xl font-bold text-[#F5F5F5] tracking-tight">Orders</h1>
        <p className="text-[#A3A3A3] mt-2">View and manage all orders placed from the POS terminal.</p>
      </div>

      <Suspense fallback={
        <div className="w-full h-[600px] bg-[#111111] border border-[#1F1F1F] rounded-xl animate-pulse"></div>
      }>
        <OrdersData searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
