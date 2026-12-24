import Link from "next/link";
import { Truck } from "lucide-react";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { SupplierForm } from "@/components/app/procurement/SupplierForm";
import { CHANNEL_LABEL } from "@/lib/i18n/procurement";
import { getAppContext } from "@/lib/server/active-store";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { listSuppliers } from "@/lib/server/services/suppliers";

export const metadata = { title: "Nhà cung cấp · StockAI" };

export default async function SuppliersPage() {
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "supplier.read");
  const suppliers = await listSuppliers(access);
  const canManage = hasPermission(access, "supplier.manage");

  return (
    <>
      <PageHeader title="Nhà cung cấp" subtitle="Danh bạ, giá nhập và độ tin cậy. Nhà cung cấp không cần tài khoản." />
      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <section className="app-card overflow-hidden">
          {suppliers.length === 0 ? (
            <EmptyState icon={Truck} title="Chưa có nhà cung cấp" compact>
              Thêm nhà cung cấp đầu tiên để bắt đầu nhận báo giá và đặt hàng.
            </EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Tên</th>
                    <th>Liên hệ ưu tiên</th>
                    <th className="text-right">Đơn đang mở</th>
                    <th>Trạng thái</th>
                  </tr>
                </thead>
                <tbody>
                  {suppliers.map((s) => (
                    <tr key={s.id}>
                      <td>
                        <Link href={`/app/suppliers/${s.id}`} className="font-[580] text-primary hover:underline">
                          {s.name}
                        </Link>
                        {s.trusted ? <span className="badge badge-success ml-2">Tin dùng</span> : null}
                      </td>
                      <td className="text-[13px]">
                        {CHANNEL_LABEL[s.preferredChannel] ?? s.preferredChannel}
                        {s.preferredChannel === "ZALO" ? (s.zalo ? ` · ${s.zalo}` : "") : s.phone ? ` · ${s.phone}` : ""}
                      </td>
                      <td className="text-right tabular-nums">{s.openOrders}</td>
                      <td>{s.status === "ACTIVE" ? <span className="badge badge-neutral">Đang hợp tác</span> : <span className="badge badge-warning">Ngừng</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        {canManage ? (
          <section className="app-card p-5">
            <h2 className="mb-4 text-[15px] font-[620]">Thêm nhà cung cấp</h2>
            <SupplierForm storeId={store.id} />
          </section>
        ) : null}
      </div>
    </>
  );
}
