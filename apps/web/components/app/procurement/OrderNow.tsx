import { Suspense } from "react";
import Link from "@/components/ui/Link";
import { Hourglass, PackageCheck, UserRound } from "lucide-react";
import { EscrowStep, ProposeSplit } from "@/components/app/chain/EscrowActions";
import { AutoRefresh } from "@/components/ui/AutoRefresh";
import { CardSkeleton } from "@/components/ui/CardSkeleton";
import { getI18n } from "@/lib/i18n/server";
import { ownerSigner } from "@/lib/server/chain/signer";
import type { StoreAccess } from "@/lib/server/permissions/access";
import { TASK_WHO, type GuideInput, type Task } from "@/lib/server/procurement/guide";
import { mayDo } from "@/lib/server/services/next-actions";
import type { getOrder } from "@/lib/server/services/orders";
import { DraftOrderEditForm } from "./DraftOrderEditForm";
import { OrderStep, type OrderAct, type OrderRef } from "./OrderActions";
import { OwnerAnswerForm, SupplierLinkPanel } from "./OrderSupplierPanel";
import { PayReadiness } from "./PayReadiness";
import { ReportProblem } from "./ReportProblem";
import { ResolveDisputeButton } from "./ResolveDisputeButton";
import { ResolverLink } from "./ResolverLink";

type Order = Awaited<ReturnType<typeof getOrder>>;
const HELD = ["Funded", "Confirmed", "Shipped", "Disputed"];

/** The one card that matters: whose turn it is, why, and the button for it. Everything else allowed now is folded below. */
export async function OrderNow({ access, order: o, guide: g, task, storeName, email }: { access: StoreAccess; order: Order; guide: GuideInput; task: Task; storeName: string; email: string }) {
  const { t, fmt } = await getI18n();
  const a = o.actions;
  const e = o.escrow;
  const state = e?.state?.name ?? null;
  const signer = e?.configured && e.canManage ? await ownerSigner(access) : null;
  const chain = signer && { signer, orderId: o.id, number: o.number };
  const mine = mayDo(access, task, g.arc);
  const ref: OrderRef = { storeId: access.storeId, orderId: o.id, version: o.version, revision: o.revision, contentHash: o.contentHash, draft: o.status === "DRAFT" };
  const amount = fmt.money(e?.terms?.amountMinor ?? o.totalMinor, e?.terms ? "USDC" : o.currency);
  const before = (at: number | null) => at !== null && at > g.now;
  const deadline = task === "WAIT_ACCEPT" || (task === "TAKE_BACK" && state === "Funded") ? g.confirmBy : task === "WAIT_SHIP" || state === "Confirmed" ? g.shipBy : g.inspectBy;
  const held = state !== null && HELD.includes(state);
  const canAsk = (state === "Confirmed" && before(g.shipBy)) || (state === "Shipped" && before(g.inspectBy));
  const dispute = o.disputes.find((d) => d.status === "OPEN");
  const last = o.confirmations.at(-1);
  const short = o.lines.some((l) => l.qtyReceived < l.qtyOrdered);
  const who = TASK_WHO[task];
  // the owner approves their own draft in one press
  const own = task === "SUBMIT" && mayDo(access, "APPROVE", g.arc);
  const text = own ? "APPROVE" : task;

  const step = (act: OrderAct, tone?: "primary" | "ghost") => <OrderStep key={act} order={ref} act={act} tone={tone} />;
  const receive = (tone: "primary" | "ghost") => <Link key="receive" href={`/app/orders/${o.id}/receive`} className={`btn btn-${tone}`}><PackageCheck size={16} aria-hidden />{t("common.receiveGoods")}</Link>;
  const report = (tone: "primary" | "ghost") => <ReportProblem key="report" storeId={access.storeId} orderId={o.id} heldText={held ? amount : null} canAsk={canAsk} tone={tone} />;
  const followed = o.links.some((l) => l.usedAt !== null && l.revocable);
  const linkPanel = (create: boolean) => <SupplierLinkPanel storeId={access.storeId} orderId={o.id} hasLiveLink={o.links.some((l) => l.active)} followed={followed} sent={o.status !== "APPROVED" && followed} contact={{ email: o.supplier.email, phone: o.supplier.phone }} subject={`${storeName} · ${o.number}`} flags={{ create, revoke: true }} />;
  const link = linkPanel(true);
  const canLink = a.createSupplierLink || o.canLinkForEscrow;
  const panelShown = (canLink && ["SEND_LINK", "WAIT_SUPPLIER", "WAIT_ACCEPT", "REVISE"].includes(task)) || (o.canLinkForEscrow && task === "WAIT_SHIP");

  function main(): React.ReactNode {
    if (!mine && task !== "WAIT_SUPPLIER" && task !== "WAIT_ACCEPT" && task !== "WAIT_DECISION") return null;
    switch (task) {
      case "SUBMIT": return step(own ? "approve" : "submit", "primary");
      case "APPROVE": return <>{step("approve", "primary")}{a.reject && step("reject")}</>;
      case "REVISE": return (
        <>
          {last?.proposal && (
            <ul className="w-full list-disc rounded-xl bg-canvas py-3 pl-9 pr-4 text-[13.5px]">
              {last.proposal.deliveryDate && <li>{t("order.changeDelivery", { date: fmt.day(last.proposal.deliveryDate) })}</li>}
              {last.proposal.lines.flatMap((l, i) => [l.qty !== null && <li key={`q${i}`}>{t("order.changeQty", { product: l.productName, qty: l.qty })}</li>, l.unitPriceMinor !== null && <li key={`p${i}`}>{t("order.changePrice", { product: l.productName, price: fmt.money(l.unitPriceMinor, o.currency) })}</li>])}
              {last.note && <li>{last.note}</li>}
            </ul>
          )}
          {step("revise", "primary")}
          {canLink && <div className="w-full">{link}</div>}
        </>
      );
      case "SEND_LINK": case "WAIT_SUPPLIER": case "WAIT_ACCEPT": return canLink ? <div className="w-full">{link}</div> : null;
      case "SECURE": case "SECURE_AGAIN": return <div className="w-full"><Suspense fallback={<CardSkeleton />}><PayReadiness access={access} order={o} e={e!} email={email} again={task === "SECURE_AGAIN"} /></Suspense></div>;
      case "TAKE_BACK": return chain && <EscrowStep {...chain} kind="REFUND_EXPIRED" />;
      case "RECEIVE": case "RECEIVE_REST": return receive("primary");
      case "RELEASE": return (
        <>
          {short && <p className="alert-error w-full">{t("escrow.acceptShort", { amount })}</p>}
          {short && a.openDispute && report("primary")}
          {chain && <EscrowStep {...chain} kind="ACCEPT_RECEIPT" tone={short ? "ghost" : "primary"} warning={short ? t("escrow.acceptShort", { amount }) : undefined} />}
          {!short && a.openDispute && report("ghost")}
        </>
      );
      case "ESCALATE": return chain && <EscrowStep {...chain} kind="ESCALATE_OVERDUE" />;
      case "ASK_DECISION": return chain && <EscrowStep {...chain} kind="OPEN_DISPUTE" />;
      case "WAIT_DECISION": return e?.canManage && dispute ? <div className="w-full"><ResolverLink storeId={access.storeId} disputeId={dispute.id} live={dispute.resolverLink} /></div> : null;
      case "CLOSE_DISPUTE": return dispute && <div className="w-full max-w-md"><ResolveDisputeButton tone="primary" storeId={access.storeId} disputeId={dispute.id} /></div>;
      case "RECORD_PAYMENT": return <a href="#payment" className="btn btn-primary">{t("guide.do.RECORD_PAYMENT")}</a>;
      case "REVIEW": return <>{step("resume", "primary")}{step("close")}</>;
      case "COMPLETE": return step("close", "primary");
      default: return null;
    }
  }

  const live = e?.live ?? false;
  const more = [
    a.edit && <div key="edit" className="w-full space-y-3"><h3 className="text-[14px] font-[620]">{t("orders.editDraftOrder")}</h3><DraftOrderEditForm storeId={access.storeId} orderId={o.id} version={o.version} note={o.note} lines={o.lines} /></div>,
    own && a.submit && step("submit"),
    a.revise && task !== "REVISE" && step("revise"),
    a.dispatch && !live && step("dispatch"),
    a.receive && g.open && task !== "RECEIVE" && task !== "RECEIVE_REST" && receive("ghost"),
    a.review && step("review"),
    o.canLinkForEscrow && task === "WAIT_SHIP" && <div key="link" className="w-full">{link}</div>,
    // an answered link still opens the order, so it can be taken back wherever no panel for it stands already
    o.canRevokeLink && !panelShown && <div key="revoke-link" className="w-full">{linkPanel(false)}</div>,
    a.openDispute && !g.disputeOpen && !["RELEASE", "ESCALATE", "TAKE_BACK"].includes(task) && report("ghost"),
    chain && state === "Authorized" && <EscrowStep key="revoke" {...chain} kind="REVOKE_ORDER" />,
    chain && !e?.cancelWanted && ["Funded", "Confirmed", "Shipped"].includes(state ?? "") && <EscrowStep key="propose" {...chain} kind="PROPOSE_CANCEL" />,
    chain && state === "Disputed" && e?.state?.settlementFrom && Date.parse(e.state.settlementFrom) <= g.now && <ProposeSplit key="split" {...chain} totalMinor={e.terms!.amountMinor} />,
    task === "ASK_DECISION" && a.openDispute && dispute && mayDo(access, "CLOSE_DISPUTE", g.arc) && <div key="settled" className="w-full max-w-md space-y-3"><h3 className="text-[14px] font-[620]">{t("report.solved")}</h3><ResolveDisputeButton storeId={access.storeId} disputeId={dispute.id} /></div>,
    a.cancel && !live && step("cancel"),
  ].filter(Boolean);

  const waiting = !mine && task !== "DONE" && task !== "ENDED";
  return (
    <section id="now" className={`app-card scroll-mt-28 p-5 sm:p-6 ${mine ? "border-primary-soft/60" : ""}`} aria-label={t("order.now")} data-testid="order-now">
      {(task === "WAIT_SECURE" || ["WAIT_SUPPLIER", "WAIT_ACCEPT", "WAIT_SHIP", "WAIT_DECISION"].includes(task)) && <AutoRefresh seconds={task === "WAIT_SECURE" ? 5 : 20} />}
      {who && (
        <p className={`badge ${mine ? "badge-accent" : "badge-neutral"}`}>{waiting ? <Hourglass size={13} /> : <UserRound size={13} />}{t(mine ? "order.yourTurn" : "order.turnOf", { who: t(`guide.who.${who}`) })}</p>
      )}
      <h2 className="mt-2.5 text-[20px] font-[660] tracking-[-0.02em]">{t(`guide.${text}`)}</h2>
      <p className="mt-1.5 max-w-[680px] text-[14px] leading-relaxed text-muted" data-testid="escrow-next">{t(`guide.${text}.why`, { supplier: o.supplier.name, amount, by: deadline ? fmt.dateTime(new Date(deadline)) : "—" })}</p>
      {task === "WAIT_DECISION" && e?.state?.settlementFrom && <p className="mt-1 text-[13px] text-muted">{t("escrow.inDispute", { at: fmt.dateTime(e.state.settlementFrom) })}</p>}
      {who === "OWNER" && !mine && <p className="mt-3 text-[13px] font-[560]">{t("escrow.onlyOwner")}</p>}
      {chain && e?.cancelWanted && (
        <div className="mt-4 space-y-3 rounded-xl bg-canvas p-4"><p className="text-[13.5px]">{t("order.cancelWanted", { supplier: o.supplier.name, amount })}</p><EscrowStep {...chain} kind="ACCEPT_CANCEL" /></div>
      )}
      <div className="mt-5 flex flex-wrap items-start gap-2 empty:hidden">{main()}</div>
      {a.recordSupplierAnswer && (task === "WAIT_SUPPLIER" || task === "SEND_LINK" || task === "REVISE") && (
        <details className="mt-5 border-t border-line-soft pt-4">
          <summary className="cursor-pointer text-[13.5px] font-[580] text-muted hover:text-ink">{t("orders.recordAnAnswerByPhoneOr")}</summary>
          <p className="mb-4 mt-2 text-[12.5px] text-muted">{t("orders.whenTheSupplierAnswersOutsideThe")}</p>
          <OwnerAnswerForm storeId={access.storeId} orderId={o.id} />
        </details>
      )}
      {more.length > 0 && (
        <details className="mt-5 border-t border-line-soft pt-4" data-testid="order-more">
          <summary className="cursor-pointer text-[13.5px] font-[580] text-muted hover:text-ink">{t("order.more")}</summary>
          <div className="mt-4 flex flex-wrap items-start gap-2">{more}</div>
        </details>
      )}
    </section>
  );
}
