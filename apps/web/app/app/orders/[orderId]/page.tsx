import { getI18n, pageTitle } from "@/lib/i18n/server";
import Link from "next/link";
import { ArrowLeft, PackageCheck } from "lucide-react";
import { EscrowPanel } from "@/components/app/chain/EscrowPanel";
import { OrderActions } from "@/components/app/procurement/OrderActions";
import { OpenDisputeForm } from "@/components/app/procurement/OrderIssuePanel";
import { EvidencePanel } from "@/components/app/procurement/EvidencePanel";
import { DraftOrderEditForm } from "@/components/app/procurement/DraftOrderEditForm";
import { OwnerAnswerForm, SupplierLinkPanel } from "@/components/app/procurement/OrderSupplierPanel";
import { PaymentPanel } from "@/components/app/procurement/PaymentPanel";
import { OrderStatusBadge } from "@/components/app/procurement/shared";
import { CONFIRM_SOURCE_LABEL, DISPUTE_REASON_LABEL, DISPUTE_STATUS_LABEL, ORDER_EVENT_LABEL } from "@/lib/i18n/procurement";
import { ownerSigner } from "@/lib/server/chain/signer";
import { getAppContext } from "@/lib/server/active-store";
import { orNotFound } from "@/lib/server/procurement/not-found";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { getOrder } from "@/lib/server/services/orders";
import { storeToday } from "@/lib/server/services/sales";

export const generateMetadata = pageTitle("orders.purchaseOrderDetailsPageTitle");

export default async function OrderDetailPage({ params }: { params: Promise<{ orderId: string }> }) {
  const { t, fmt } = await getI18n();
  const { orderId } = await params;
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "order.read");
  const o = await orNotFound(getOrder(access, orderId));
  const a = o.actions;
  const hasLive = o.links.some((l) => l.active);
  const mayPay = hasPermission(access, "payment.record");
  const pendingOpen = o.lines.some((l) => l.qtyOpen > 0);

  return (
    <>
      <Link href="/app/orders" className="mb-3 inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-ink">
        <ArrowLeft size={15} aria-hidden />{" "}{t("common.purchaseOrders")}
      </Link>
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <OrderStatusBadge status={o.status} />
            {o.disputed ? <span className="badge badge-danger">{t("orders.inDispute")}</span> : null}
          </div>
          <h1 className="text-[26px] font-[680] tracking-[-0.03em]">{t("common.order", { number: o.number })}</h1>
          <p className="mt-1 text-[14px] text-muted">
            {t("orders.created", { name: o.supplier.name, createdAt: fmt.dateTime(o.createdAt) })}
          </p>
        </div>
        {a.receive && pendingOpen ? (
          <Link href={`/app/orders/${o.id}/receive`} className="btn btn-primary btn-sm">
            <PackageCheck size={16} aria-hidden />{" "}{t("common.receiveGoods")}
          </Link>
        ) : null}
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="app-card p-4">
          <p className="text-[12px] text-muted">{t("orders.totalAmount")}</p>
          <p className="mt-1 text-[20px] font-[660] tabular-nums">{fmt.money(o.totalMinor, o.currency)}</p>
          <p className="mt-1 text-[12px] text-subtle">{t("orders.goodsDelivery", { subtotalVnd: fmt.money(o.subtotalMinor, o.currency), shippingFeeVnd: fmt.money(o.shippingFeeMinor, o.currency) })}</p>
        </div>
        <div className="app-card p-4">
          <p className="text-[12px] text-muted">{t("common.expectedDeliveryDate")}</p>
          <p className="mt-1 text-[20px] font-[660]">{fmt.day(o.expectedDeliveryDate)}</p>
        </div>
        <div className="app-card p-4">
          <p className="text-[12px] text-muted">{t("common.deliveryDeadline")}</p>
          <p className="mt-1 text-[20px] font-[660]">{fmt.dateTime(o.deliveryDeadline)}</p>
          {o.deliveryOverdue ? <p className="mt-1 text-[12px] font-[580] text-danger">{t("orders.theDeadlineHasPassedAndThere")}</p> : null}
        </div>
      </div>

      <section className="app-card mt-6 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="data-table is-stacked">
            <thead>
              <tr>
                <th>{t("common.products")}</th>
                <th className="text-right">{t("orders.ordered")}</th>
                <th className="text-right">{t("orders.received")}</th>
                <th className="text-right">{t("orders.shortClosed")}</th>
                <th className="text-right">{t("common.outstanding")}</th>
                <th className="text-right">{t("common.unitPrice")}</th>
                <th className="text-right">{t("common.amount")}</th>
              </tr>
            </thead>
            <tbody>
              {o.lines.map((l) => (
                <tr key={l.id}>
                  <td>
                    {l.productName} <span className="text-subtle">· {l.sku}</span>
                  </td>
                  <td data-label={t("orders.ordered")} className="text-right tabular-nums">
                    {l.qtyOrdered} {fmt.unit(l.baseUnit)}
                  </td>
                  <td data-label={t("orders.received")} className="text-right tabular-nums">{l.qtyReceived}</td>
                  <td data-label={t("orders.shortClosed")} className="text-right tabular-nums">{l.qtyShort}</td>
                  <td data-label={t("common.outstanding")} className="text-right tabular-nums">{l.qtyOpen}</td>
                  <td data-label={t("common.unitPrice")} className="text-right tabular-nums">{fmt.money(l.unitPriceMinor, o.currency)}</td>
                  <td data-label={t("common.amount")} className="text-right tabular-nums">{fmt.money(l.lineTotalMinor, o.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {o.payment && !["DRAFT", "PENDING_APPROVAL", "REJECTED"].includes(o.status) && (o.status !== "CANCELED" || o.paymentEntries.length > 0) ? (
        <PaymentPanel
          key={o.version}
          storeId={store.id}
          orderId={o.id}
          version={o.version}
          currency={o.currency}
          today={storeToday(store.timezone)}
          payment={o.payment}
          entries={o.paymentEntries}
          can={{
            pay: mayPay && o.status !== "CANCELED",
            compare: mayPay && ["RECEIVED", "NEEDS_REVIEW", "CLOSED", "CANCELED"].includes(o.status) && o.payment.status !== "RECONCILED_MANUAL" && o.payment.status !== "NOT_RECORDED",
            takeBack: mayPay,
          }}
          showBlock={a.close}
        />
      ) : null}

      {o.escrow && !["DRAFT", "PENDING_APPROVAL", "REJECTED"].includes(o.status) ? <EscrowPanel order={o} e={o.escrow} signer={await ownerSigner(access)} storeId={store.id} now={new Date().getTime()} /> : null}

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <section className="app-card space-y-5 p-5">
          <h2 className="text-[15px] font-[620]">{t("orders.nextStep")}</h2>
          {o.status === "APPROVED" && o.confirmations.at(-1)?.decision === "CHANGE_REQUESTED" && o.confirmations.at(-1)?.revision === o.revision ? (
            <p role="status" className="rounded-lg bg-primary-light px-4 py-3 text-[13px]">{t("order.changeOpen")}</p>
          ) : null}
          {a.edit ? (
            <div className="space-y-3 border-b border-line-soft pb-5">
              <h3 className="text-[14px] font-[620]">{t("orders.editDraftOrder")}</h3>
              <p className="text-[12.5px] text-muted">{t("orders.youCanEditOnlyWhileThe")}</p>
              <DraftOrderEditForm storeId={store.id} orderId={o.id} version={o.version} note={o.note} lines={o.lines} />
            </div>
          ) : null}
          <OrderActions
            storeId={store.id}
            orderId={o.id}
            version={o.version}
            revision={o.revision}
            contentHash={o.contentHash}
            flags={{ submit: a.submit, approve: a.approve, reject: a.reject, cancel: a.cancel, dispatch: a.dispatch, review: a.review, resumeReview: a.resumeReview, close: a.close, revise: a.revise }}
          />
          {a.createSupplierLink || o.canLinkForEscrow ? (
            <div className="border-t border-line-soft pt-5">
              <h3 className="mb-1 text-[14px] font-[620]">{t("orders.confirmWithTheSupplier")}</h3>
              <p className="mb-4 text-[12.5px] text-muted">{t("orders.sendAPrivateLinkByZalo")}</p>
              <SupplierLinkPanel storeId={store.id} orderId={o.id} hasLiveLink={hasLive} contact={{ email: o.supplier.email, phone: o.supplier.phone }} subject={`${store.name} · ${o.number}`} flags={{ create: a.createSupplierLink || o.canLinkForEscrow, revoke: a.createSupplierLink || o.canLinkForEscrow }} />
            </div>
          ) : null}
          {a.recordSupplierAnswer ? (
            <div className="border-t border-line-soft pt-5">
              <h3 className="mb-1 text-[14px] font-[620]">{t("orders.recordAnAnswerByPhoneOr")}</h3>
              <p className="mb-4 text-[12.5px] text-muted">{t("orders.whenTheSupplierAnswersOutsideThe")}</p>
              <OwnerAnswerForm storeId={store.id} orderId={o.id} />
            </div>
          ) : null}
        </section>

        <section className="app-card space-y-5 p-5">
          <h2 className="text-[15px] font-[620]">{t("orders.historyAndConfirmations")}</h2>
          {o.confirmations.length > 0 ? (
            <ul className="space-y-2 text-[13px]">
              {o.confirmations.map((c) => (
                <li key={c.id} className="rounded-lg bg-canvas/60 px-3 py-2">
                  <span className="font-[580]">{c.decision === "CONFIRMED" ? t("common.confirmed") : t(c.decision === "CHANGE_REQUESTED" ? "order.changeRequested" : "orders.declined")}</span> · {t(CONFIRM_SOURCE_LABEL[c.source] ?? c.source)} · {fmt.dateTime(c.at)}
                  {c.proposal ? (
                    <ul className="mt-1 list-disc pl-5 text-muted">
                      {c.proposal.deliveryDate ? <li>{t("order.changeDelivery", { date: fmt.day(c.proposal.deliveryDate) })}</li> : null}
                      {c.proposal.lines.flatMap((l, i) => [
                        l.qty !== null ? <li key={`q${i}`}>{t("order.changeQty", { product: l.productName, qty: l.qty })}</li> : null,
                        l.unitPriceMinor !== null ? <li key={`p${i}`}>{t("order.changePrice", { product: l.productName, price: fmt.money(l.unitPriceMinor, o.currency) })}</li> : null,
                      ])}
                    </ul>
                  ) : null}
                  {c.note ? <span className="block text-muted">{c.note}</span> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[13px] text-muted">{t("orders.theSupplierHasNotConfirmedThe")}</p>
          )}
          <ol className="space-y-2 text-[12.5px] text-muted">
            {o.events.map((e) => (
              <li key={e.id}>
                {fmt.dateTime(e.at)} · {t(ORDER_EVENT_LABEL[e.action] ?? e.action)} · {e.source === "APP" ? t("orders.inTheApp") : e.source === "SUPPLIER_LINK" ? t("orders.supplierThroughTheLink") : e.source === "OWNER_PHONE" ? t("orders.recordedByTheStoreOwner") : t("orders.system")}
                {e.note ? ` · ${e.note}` : ""}
              </li>
            ))}
          </ol>
          {o.receipts.length > 0 ? (
            <div className="border-t border-line-soft pt-4 text-[13px]">
              <h3 className="mb-2 font-[620]">{t("orders.goodsReceipts")}</h3>
              <ul className="space-y-1">
                {o.receipts.map((r) => (
                  <li key={r.id}>
                    {t("orders.receiptGoodDamagedWrong", { deliveryRef: r.deliveryRef, receivedAt: fmt.dateTime(r.receivedAt), value: r.lines.reduce((s, l) => s + l.qtyGood, 0), value2: r.lines.reduce((s, l) => s + l.qtyDamaged, 0), value3: r.lines.reduce((s, l) => s + l.qtyWrong, 0) })}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <div className="border-t border-line-soft pt-4">
            <h3 className="mb-3 text-[14px] font-[620]">{t("orders.deliveryEvidence")}</h3>
            <EvidencePanel storeId={store.id} orderId={o.id} proofs={o.proofs} canRecord={a.receive || a.openDispute} />
          </div>
          {o.disputes.length > 0 ? (
            <ul className="space-y-2 text-[13px]">
              {o.disputes.map((d) => (
                <li key={d.id} className="rounded-lg bg-canvas/60 px-3 py-2">
                  {t("orders.dispute", { value: t(DISPUTE_REASON_LABEL[d.reason] ?? d.reason), value2: t(DISPUTE_STATUS_LABEL[d.status] ?? d.status) })}
                  {d.evidenceHash ? (
                    <span className="block font-mono text-[11.5px] text-subtle">
                      {t("orders.evidenceAtOpeningItemsHashCaptured", { evidenceCount: d.evidenceCount, value: d.evidenceHash.slice(0, 16), evidenceSnapshotAt: fmt.dateTime(d.evidenceSnapshotAt) })}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
          {a.openDispute ? (
            <div className="space-y-4 border-t border-line-soft pt-5">
              <h3 className="text-[14px] font-[620]">{t("common.openADispute")}</h3>
              <p className="text-[12.5px] text-muted">{t("orders.aDisputeIsOnlyARecord")}</p>
              <OpenDisputeForm storeId={store.id} orderId={o.id} />
            </div>
          ) : null}
        </section>
      </div>
    </>
  );
}
