import Link from "next/link";
import { ArrowLeft, PackageCheck } from "lucide-react";
import { OrderActions } from "@/components/app/procurement/OrderActions";
import { OpenDisputeForm } from "@/components/app/procurement/OrderIssuePanel";
import { EvidencePanel } from "@/components/app/procurement/EvidencePanel";
import { DraftOrderEditForm } from "@/components/app/procurement/DraftOrderEditForm";
import { OwnerAnswerForm, SupplierLinkPanel } from "@/components/app/procurement/OrderSupplierPanel";
import { OrderStatusBadge, fmtDateTime, fmtDay } from "@/components/app/procurement/shared";
import { CONFIRM_SOURCE_LABEL, DISPUTE_REASON_LABEL, DISPUTE_STATUS_LABEL } from "@/lib/i18n/procurement";
import { formatVnd } from "@/lib/i18n/vi";
import { getAppContext } from "@/lib/server/active-store";
import { orNotFound } from "@/lib/server/procurement/not-found";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { getOrder } from "@/lib/server/services/orders";

export const metadata = { title: "Chi tiết đơn nhập · StockAI" };

export default async function OrderDetailPage({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "order.read");
  const o = await orNotFound(getOrder(access, orderId));
  const a = o.actions;
  const hasLive = o.links.some((l) => l.active);
  const pendingOpen = o.lines.some((l) => l.qtyOpen > 0);

  return (
    <>
      <Link href="/app/orders" className="mb-3 inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-ink">
        <ArrowLeft size={15} aria-hidden /> Đơn nhập hàng
      </Link>
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <OrderStatusBadge status={o.status} />
            {o.disputed ? <span className="badge badge-danger">Đang có tranh chấp</span> : null}
          </div>
          <h1 className="text-[26px] font-[680] tracking-[-0.03em]">Đơn {o.number}</h1>
          <p className="mt-1 text-[14px] text-muted">
            {o.supplier.name} · tạo lúc {fmtDateTime(o.createdAt)}
          </p>
        </div>
        {a.receive && pendingOpen ? (
          <Link href={`/app/orders/${o.id}/receive`} className="btn btn-primary btn-sm">
            <PackageCheck size={16} aria-hidden /> Ghi nhận hàng nhập
          </Link>
        ) : null}
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="app-card p-4">
          <p className="text-[12px] text-muted">Tổng tiền</p>
          <p className="mt-1 text-[20px] font-[660] tabular-nums">{formatVnd(o.totalVnd)}</p>
          <p className="mt-1 text-[12px] text-subtle">Hàng {formatVnd(o.subtotalVnd)} · phí giao {formatVnd(o.shippingFeeVnd)}</p>
        </div>
        <div className="app-card p-4">
          <p className="text-[12px] text-muted">Ngày nhận dự kiến</p>
          <p className="mt-1 text-[20px] font-[660]">{fmtDay(o.expectedDeliveryDate)}</p>
        </div>
        <div className="app-card p-4">
          <p className="text-[12px] text-muted">Hạn giao</p>
          <p className="mt-1 text-[20px] font-[660]">{fmtDateTime(o.deliveryDeadline)}</p>
          {o.deliveryOverdue ? <p className="mt-1 text-[12px] font-[580] text-danger">Đã quá hạn giao và chưa có phiếu nhận hàng.</p> : null}
        </div>
      </div>

      <section className="app-card mt-6 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead>
              <tr>
                <th>Sản phẩm</th>
                <th className="text-right">Đặt</th>
                <th className="text-right">Đã nhận</th>
                <th className="text-right">Thiếu (đã đóng)</th>
                <th className="text-right">Còn chờ</th>
                <th className="text-right">Đơn giá</th>
                <th className="text-right">Thành tiền</th>
              </tr>
            </thead>
            <tbody>
              {o.lines.map((l) => (
                <tr key={l.id}>
                  <td>
                    {l.productName} <span className="text-subtle">· {l.sku}</span>
                  </td>
                  <td className="text-right tabular-nums">
                    {l.qtyOrdered} {l.baseUnit}
                  </td>
                  <td className="text-right tabular-nums">{l.qtyReceived}</td>
                  <td className="text-right tabular-nums">{l.qtyShort}</td>
                  <td className="text-right tabular-nums">{l.qtyOpen}</td>
                  <td className="text-right tabular-nums">{formatVnd(l.unitPriceVnd)}</td>
                  <td className="text-right tabular-nums">{formatVnd(l.lineTotalVnd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <section className="app-card space-y-5 p-5">
          <h2 className="text-[15px] font-[620]">Việc tiếp theo</h2>
          {a.edit ? (
            <div className="space-y-3 border-b border-line-soft pb-5">
              <h3 className="text-[14px] font-[620]">Sửa đơn nháp</h3>
              <p className="text-[12.5px] text-muted">Chỉ sửa được khi đơn còn là nháp. Sau khi gửi duyệt, đơn không đổi được nữa.</p>
              <DraftOrderEditForm storeId={store.id} orderId={o.id} version={o.version} note={o.note} lines={o.lines} />
            </div>
          ) : null}
          <OrderActions
            storeId={store.id}
            orderId={o.id}
            version={o.version}
            revision={o.revision}
            contentHash={o.contentHash}
            flags={{ submit: a.submit, approve: a.approve, reject: a.reject, cancel: a.cancel, dispatch: a.dispatch, review: a.review, resumeReview: a.resumeReview, close: a.close }}
          />
          {a.createSupplierLink ? (
            <div className="border-t border-line-soft pt-5">
              <h3 className="mb-1 text-[14px] font-[620]">Xác nhận với nhà cung cấp</h3>
              <p className="mb-4 text-[12.5px] text-muted">Gửi liên kết riêng qua Zalo hoặc tin nhắn. Nhà cung cấp không cần tài khoản.</p>
              <SupplierLinkPanel storeId={store.id} orderId={o.id} hasLiveLink={hasLive} flags={{ create: a.createSupplierLink, revoke: a.createSupplierLink }} />
            </div>
          ) : null}
          {a.recordSupplierAnswer ? (
            <div className="border-t border-line-soft pt-5">
              <h3 className="mb-1 text-[14px] font-[620]">Ghi nhận qua điện thoại hoặc Zalo</h3>
              <p className="mb-4 text-[12.5px] text-muted">Khi nhà cung cấp trả lời ngoài liên kết, ghi lại ở đây. Mục này được lưu riêng, không coi như nhà cung cấp tự xác nhận.</p>
              <OwnerAnswerForm storeId={store.id} orderId={o.id} />
            </div>
          ) : null}
        </section>

        <section className="app-card space-y-5 p-5">
          <h2 className="text-[15px] font-[620]">Lịch sử và xác nhận</h2>
          {o.confirmations.length > 0 ? (
            <ul className="space-y-2 text-[13px]">
              {o.confirmations.map((c) => (
                <li key={c.id} className="rounded-lg bg-canvas/60 px-3 py-2">
                  <span className="font-[580]">{c.decision === "CONFIRMED" ? "Đã xác nhận" : "Đã từ chối"}</span> · {CONFIRM_SOURCE_LABEL[c.source] ?? c.source} · {fmtDateTime(c.at)}
                  {c.note ? <span className="block text-muted">{c.note}</span> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[13px] text-muted">Nhà cung cấp chưa xác nhận đơn.</p>
          )}
          <ol className="space-y-2 text-[12.5px] text-muted">
            {o.events.map((e) => (
              <li key={e.id}>
                {fmtDateTime(e.at)} · {e.action} · {e.source === "APP" ? "trong ứng dụng" : e.source === "SUPPLIER_LINK" ? "nhà cung cấp qua liên kết" : e.source === "OWNER_PHONE" ? "chủ cửa hàng ghi nhận" : "hệ thống"}
                {e.note ? ` · ${e.note}` : ""}
              </li>
            ))}
          </ol>
          {o.receipts.length > 0 ? (
            <div className="border-t border-line-soft pt-4 text-[13px]">
              <h3 className="mb-2 font-[620]">Phiếu nhận hàng</h3>
              <ul className="space-y-1">
                {o.receipts.map((r) => (
                  <li key={r.id}>
                    Phiếu {r.deliveryRef} · {fmtDateTime(r.receivedAt)} · nhận tốt{" "}
                    {r.lines.reduce((s, l) => s + l.qtyGood, 0)}, hỏng {r.lines.reduce((s, l) => s + l.qtyDamaged, 0)}, sai {r.lines.reduce((s, l) => s + l.qtyWrong, 0)}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <div className="border-t border-line-soft pt-4">
            <h3 className="mb-3 text-[14px] font-[620]">Bằng chứng giao hàng</h3>
            <EvidencePanel storeId={store.id} orderId={o.id} proofs={o.proofs} canRecord={a.receive || a.openDispute} />
          </div>
          {o.disputes.length > 0 ? (
            <ul className="space-y-2 text-[13px]">
              {o.disputes.map((d) => (
                <li key={d.id} className="rounded-lg bg-canvas/60 px-3 py-2">
                  Tranh chấp: {DISPUTE_REASON_LABEL[d.reason] ?? d.reason} · {DISPUTE_STATUS_LABEL[d.status] ?? d.status}
                  {d.evidenceHash ? (
                    <span className="block font-mono text-[11.5px] text-subtle">
                      Bằng chứng khi mở: {d.evidenceCount} mục · hash {d.evidenceHash.slice(0, 16)}… (chụp lúc {fmtDateTime(d.evidenceSnapshotAt)})
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
          {a.openDispute ? (
            <div className="space-y-4 border-t border-line-soft pt-5">
              <h3 className="text-[14px] font-[620]">Mở tranh chấp</h3>
              <p className="text-[12.5px] text-muted">Hồ sơ tranh chấp chỉ ghi nhận, không tự động hoàn tiền hay giữ tiền. Chủ cửa hàng xử lý trong ứng dụng.</p>
              <OpenDisputeForm storeId={store.id} orderId={o.id} />
            </div>
          ) : null}
        </section>
      </div>
    </>
  );
}
