import Link from "next/link";
import { PackageOpen } from "lucide-react";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { OrderStatusBadge, fmtDay } from "@/components/app/procurement/shared";
import { getAppContext } from "@/lib/server/active-store";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { listIncoming } from "@/lib/server/services/receipts";

export const metadata = { title: "Hàng đang về · StockAI" };

export default async function IncomingPage() {
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "order.read");
  const { counted, unconfirmed } = await listIncoming(access);

  return (
    <>
      <PageHeader
        title="Hàng đang về"
        subtitle="Chỉ tính vào tồn dự kiến khi nhà cung cấp đã xác nhận đơn. Đơn chưa xác nhận được liệt kê riêng."
      />
      <section className="app-card mb-6 overflow-hidden">
        <h2 className="border-b border-line-soft px-5 py-3 text-[14px] font-[620]">Đã tính vào tồn dự kiến</h2>
        {counted.length === 0 ? (
          <EmptyState icon={PackageOpen} title="Không có hàng đang về đã xác nhận" compact>
            Khi nhà cung cấp xác nhận đơn, hàng sẽ hiện ở đây.
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Sản phẩm</th>
                  <th className="text-right">Còn về</th>
                  <th>Đơn</th>
                </tr>
              </thead>
              <tbody>
                {counted.map((c) => (
                  <tr key={c.productId}>
                    <td>
                      {c.productName} <span className="text-subtle">· {c.sku}</span>
                    </td>
                    <td className="text-right tabular-nums">
                      {c.open} {c.baseUnit}
                    </td>
                    <td className="text-[13px]">
                      {(c.orders as { orderId: string; orderNumber: string; supplierName: string; status: string; open: number; expectedDeliveryDate: string }[]).map((o) => (
                        <span key={o.orderId} className="mr-3 inline-flex items-center gap-1.5">
                          <Link href={`/app/orders/${o.orderId}`} className="text-primary hover:underline">
                            {o.orderNumber}
                          </Link>
                          <OrderStatusBadge status={o.status} /> {o.supplierName} · dự kiến {fmtDay(o.expectedDeliveryDate)}
                        </span>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {unconfirmed.length > 0 ? (
        <section className="app-card overflow-hidden">
          <h2 className="border-b border-line-soft px-5 py-3 text-[14px] font-[620]">Chưa tính vào tồn (chờ nhà cung cấp xác nhận)</h2>
          <ul className="divide-y divide-line-soft text-[13.5px]">
            {(unconfirmed as { orderId: string; orderNumber: string; productName: string; supplierName: string; status: string; open: number }[]).map((u) => (
              <li key={`${u.orderId}-${u.productName}`} className="flex flex-wrap items-center gap-2 px-5 py-3">
                <Link href={`/app/orders/${u.orderId}`} className="font-[580] text-primary hover:underline">
                  {u.orderNumber}
                </Link>
                <OrderStatusBadge status={u.status} />
                <span>
                  {u.productName} · {u.open} · {u.supplierName}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
