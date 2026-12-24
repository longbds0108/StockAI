import Link from "next/link";
import { ClipboardList } from "lucide-react";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { fmtDay, OrderStatusBadge } from "@/components/app/procurement/shared";
import { formatVnd } from "@/lib/i18n/vi";
import { getAppContext } from "@/lib/server/active-store";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { listOrders } from "@/lib/server/services/orders";

export const metadata = { title: "Đơn nhập hàng · StockAI" };

export default async function OrdersPage({ searchParams }: { searchParams: Promise<{ status?: string; supplierId?: string }> }) {
  const sp = await searchParams;
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "order.read");
  const orders = await listOrders(access, { status: sp.status, supplierId: sp.supplierId, limit: 100 });
  const canCreate = hasPermission(access, "order.create");

  return (
    <>
      <PageHeader
        title="Đơn nhập hàng"
        subtitle="Mỗi đơn cần chủ cửa hàng duyệt. Không có đơn nào được đặt tự động."
        action={canCreate ? <Link href="/app/orders/new" className="btn btn-primary btn-sm">Tạo đơn nhập</Link> : undefined}
      />
      <section className="app-card overflow-hidden">
        {orders.length === 0 ? (
          <EmptyState icon={ClipboardList} title="Chưa có đơn nhập hàng" compact>
            Tạo đơn từ báo giá đã xác nhận, hoặc từ đề xuất dự báo.
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Số đơn</th>
                  <th>Nhà cung cấp</th>
                  <th>Trạng thái</th>
                  <th>Ngày nhận dự kiến</th>
                  <th className="text-right">Tổng (₫)</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.id}>
                    <td>
                      <Link href={`/app/orders/${o.id}`} className="font-[580] text-primary hover:underline">
                        {o.number}
                      </Link>
                      {o.disputed ? <span className="badge badge-danger ml-2">Tranh chấp</span> : null}
                    </td>
                    <td>{o.supplierName}</td>
                    <td>
                      <OrderStatusBadge status={o.status} />
                    </td>
                    <td>{fmtDay(o.expectedDeliveryDate)}</td>
                    <td className="text-right tabular-nums">{formatVnd(o.totalVnd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
