import Link from "next/link";
import { Gavel } from "lucide-react";
import { ResolveDisputeButton } from "@/components/app/procurement/ResolveDisputeButton";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { fmtDateTime } from "@/components/app/procurement/shared";
import { DISPUTE_REASON_LABEL, DISPUTE_STATUS_LABEL } from "@/lib/i18n/procurement";
import { getAppContext } from "@/lib/server/active-store";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { listDisputes } from "@/lib/server/services/disputes";

export const metadata = { title: "Tranh chấp · StockAI" };

export default async function DisputesPage() {
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "order.read");
  const disputes = await listDisputes(access);
  const canResolve = hasPermission(access, "order.approve");

  return (
    <>
      <PageHeader
        title="Tranh chấp"
        subtitle="Hồ sơ bảo vệ người mua, lưu ngoài chuỗi. Không có tiền nào được giữ, hoàn hay chuyển qua hồ sơ này."
      />
      {disputes.length === 0 ? (
        <section className="app-card">
          <EmptyState icon={Gavel} title="Chưa có tranh chấp" compact>
            Mở tranh chấp từ trang chi tiết đơn khi giao thiếu, sai hoặc hỏng hàng.
          </EmptyState>
        </section>
      ) : (
        <div className="space-y-4">
          {disputes.map((d) => (
            <section key={d.id} className="app-card p-5">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <span className={`badge badge-${d.status === "OPEN" ? "warning" : "success"}`}>{DISPUTE_STATUS_LABEL[d.status] ?? d.status}</span>
                <span className="font-[620]">{DISPUTE_REASON_LABEL[d.reason] ?? d.reason}</span>
                <Link href={`/app/orders/${d.order.id}`} className="text-[13px] text-primary hover:underline">
                  Đơn {d.order.number} · {d.order.supplierName}
                </Link>
              </div>
              <p className="text-[14px]">{d.description}</p>
              <p className="mt-1 text-[12px] text-subtle">Mở lúc {fmtDateTime(d.openedAt)}</p>
              <ol className="mt-3 space-y-1 text-[12.5px] text-muted">
                {d.timeline.map((e, i) => (
                  <li key={`${e.at}-${i}`}>
                    {fmtDateTime(e.at)} · {e.action}
                    {e.note ? ` · ${e.note}` : ""}
                  </li>
                ))}
              </ol>
              {d.status === "OPEN" && canResolve ? (
                <div className="mt-4 max-w-md border-t border-line-soft pt-4">
                  <ResolveDisputeButton storeId={store.id} disputeId={d.id} />
                </div>
              ) : null}
            </section>
          ))}
        </div>
      )}
    </>
  );
}
