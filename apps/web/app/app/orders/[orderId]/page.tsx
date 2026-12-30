import { getI18n, pageTitle } from "@/lib/i18n/server";
import Link from "@/components/ui/Link";
import { ArrowLeft } from "lucide-react";
import { TransactionDetails } from "@/components/app/chain/TransactionDetails";
import { OrderNow } from "@/components/app/procurement/OrderNow";
import { EvidencePanel } from "@/components/app/procurement/EvidencePanel";
import { PaymentPanel } from "@/components/app/procurement/PaymentPanel";
import { OrderStatusBadge } from "@/components/app/procurement/shared";
import { Fold } from "@/components/ui/Fold";
import { Stepper } from "@/components/ui/Stepper";
import { ESCROW_LABEL, ESCROW_TONE } from "@/lib/i18n/chain";
import { CONFIRM_SOURCE_LABEL, DISPUTE_REASON_LABEL, DISPUTE_STATUS_LABEL, ORDER_EVENT_LABEL } from "@/lib/i18n/procurement";
import { getAppContext } from "@/lib/server/active-store";
import { nextTask, stagesDone, stagesOf, type Stage } from "@/lib/server/procurement/guide";
import { orNotFound } from "@/lib/server/procurement/not-found";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { guideOf } from "@/lib/server/services/next-actions";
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
  const mayPay = hasPermission(access, "payment.record");
  const g = guideOf(o, new Date().getTime());
  const task = nextTask(g);
  const state = o.escrow?.state?.name ?? null;
  const ended = o.status === "REJECTED" || o.status === "CANCELED";
  const seen = (...names: string[]) => o.escrow?.evidence.findLast((v) => names.includes(v.name))?.at ?? null;
  const shippedAt = seen("OrderShipped") ?? o.events.findLast((e) => e.action === "dispatch")?.at ?? null;
  const done = stagesDone(g, { approved: o.approvedAt !== null, shipped: shippedAt !== null, paid: o.paymentEntries.length > 0 && g.paymentSettled });
  const stages = stagesOf(g.arc);
  // a reported problem is about the goods, wherever the money stands
  const current = ended ? undefined : o.disputed ? "RECEIVED" : stages.find((s) => !done[s]);
  const when: Record<Stage, string | null> = {
    CREATED: o.createdAt, APPROVED: o.approvedAt, CONFIRMED: o.supplierConfirmedAt, SECURED: seen("OrderFunded"), DELIVERY: shippedAt ?? o.receipts[0]?.receivedAt ?? null,
    RECEIVED: o.receipts.at(-1)?.receivedAt ?? null, PAID: g.arc ? seen("OrderSettled", "OrderPartiallySettled", "DisputeResolved") : (o.paymentEntries.at(-1)?.at ?? null), COMPLETED: o.closedAt,
  };

  return (
    <>
      <Link href="/app/orders" className="mb-3 inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-ink">
        <ArrowLeft size={15} aria-hidden />{" "}{t("common.purchaseOrders")}
      </Link>
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <OrderStatusBadge status={o.status} />
            {state ? <span className={`badge badge-${ESCROW_TONE[state]}`} data-testid="escrow-state">{t(ESCROW_LABEL[state]!)}</span> : null}
            {o.disputed ? <span className="badge badge-danger">{t("orders.inDispute")}</span> : null}
          </div>
          <h1 className="text-[26px] font-[680] tracking-[-0.03em]">{t("common.order", { number: o.number })}</h1>
          <p className="mt-1 text-[14px] text-muted">
            {t("orders.created", { name: o.supplier.name, createdAt: fmt.dateTime(o.createdAt) })}
          </p>
        </div>
        <div className="sm:text-right">
          <p className="num text-[24px] font-[660]">{fmt.money(o.totalMinor, o.currency)}</p>
          <p className="text-[12.5px] text-subtle">{t("orders.goodsDelivery", { subtotalVnd: fmt.money(o.subtotalMinor, o.currency), shippingFeeVnd: fmt.money(o.shippingFeeMinor, o.currency) })}</p>
        </div>
      </div>

      <div className="space-y-5">
        <div className="app-card px-5 py-4 sm:px-6">
          <Stepper label={t("guide.timeline")} items={stages.map((s) => ({ key: s, label: t(`guide.stage.${s}`), done: done[s] && s !== current, now: s === current, note: done[s] && when[s] ? fmt.dateTime(when[s]) : undefined }))} />
        </div>

        <OrderNow access={access} order={o} guide={g} task={task} storeName={store.name} email={actor.email ?? "—"} />

        <section className="app-card overflow-hidden" aria-label={t("order.goods")}>
          <div className="card-head flex-wrap">
            <h2 className="card-title">{t("order.goods")}</h2>
            <p className="text-[12.5px] text-muted">{t("common.expectedDeliveryDate")}: <b className="font-[600] text-ink">{fmt.day(o.expectedDeliveryDate)}</b>{o.deliveryOverdue && <span className="ml-2 font-[580] text-danger">{t("orders.theDeadlineHasPassedAndThere")}</span>}</p>
          </div>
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

        <div id="payment" className="scroll-mt-28 empty:hidden [&>section]:mt-0">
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
        </div>

        {o.escrow && !["DRAFT", "PENDING_APPROVAL", "REJECTED"].includes(o.status) && (
          <Fold id="transaction" title={t("order.transaction")} open={o.escrow.operations.some((x) => x.state === "NEEDS_REVIEW")}><TransactionDetails e={o.escrow} storeId={store.id} /></Fold>
        )}

        {!["DRAFT", "PENDING_APPROVAL"].includes(o.status) && (
          <Fold title={t("orders.deliveryEvidence")} badge={o.proofs.length > 0 && <span className="badge badge-neutral">{o.proofs.length}</span>}>
            <EvidencePanel storeId={store.id} orderId={o.id} proofs={o.proofs} canRecord={a.receive || a.openDispute} />
          </Fold>
        )}

        <Fold title={t("orders.historyAndConfirmations")}>
          <div className="space-y-5">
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
          </div>
        </Fold>
      </div>
    </>
  );
}
