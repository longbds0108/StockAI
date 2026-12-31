import { getI18n, pageTitle } from "@/lib/i18n/server";
import Link from "@/components/ui/Link";
import { Gavel } from "lucide-react";
import { ResolverLink } from "@/components/app/procurement/ResolverLink";
import { ResolveDisputeButton } from "@/components/app/procurement/ResolveDisputeButton";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";

import { DISPUTE_EVENT_LABEL, DISPUTE_REASON_LABEL, DISPUTE_STATUS_LABEL, PROOF_KIND_LABEL } from "@/lib/i18n/procurement";
import { getAppContext } from "@/lib/server/active-store";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { listDisputes } from "@/lib/server/services/disputes";
import { listEscrows } from "@/lib/server/services/escrow";
import { chainConfig } from "@/lib/server/chain/config";
import { ESCROW_LABEL, ESCROW_TONE } from "@/lib/i18n/chain";

export const generateMetadata = pageTitle("orders.disputesPageTitle");

export default async function DisputesPage() {
  const { t, fmt } = await getI18n();
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "order.read");
  const disputes = await listDisputes(access);
  const canResolve = hasPermission(access, "order.approve");
  const arc = store.mode === "ARC_TESTNET";
  // newest escrow attempt of each order
  const escrow = new Map((arc ? await listEscrows(access) : []).reverse().map((e) => [e.orderId, e]));

  /** the note of an event is a code, a resolver's decision, or a person's own words */
  const noteText = (action: string, note: string) => {
    if (action === "open") return t(DISPUTE_REASON_LABEL[note] ?? note);
    if (action === "proof_added") return t(PROOF_KIND_LABEL[note] ?? note);
    const [amount, , ...reason] = note.split(" | ");
    return action === "resolver_decision" ? t("dispute.decision", { amount: fmt.money(amount, "USDC"), reason: reason.join(" | ") }) : note;
  };

  /** The resolver can decide only what is on the chain, so the link for them comes after that step. */
  const chainStep = (d: (typeof disputes)[number]) => {
    const state = escrow.get(d.order.id)?.state;
    if (state === "Disputed") return <ResolverLink storeId={store.id} disputeId={d.id} live={d.resolverLink} />;
    if (state === "Confirmed" || state === "Shipped") {
      return (
        <div className="space-y-3">
          <p className="text-[13.5px] leading-relaxed">{t("dispute.putOnChain")}</p>
          <Link href={`/app/orders/${d.order.id}`} className="btn btn-primary btn-sm w-fit">{t("dispute.openOrder")}</Link>
        </div>
      );
    }
    return state === "Settled" || state === "PartiallySettled" || state === "Refunded" ? <p className="text-[13.5px] leading-relaxed">{t("dispute.moneyDone")}</p> : null;
  };

  return (
    <>
      <PageHeader
        title={t("common.disputes")}
        subtitle={t(arc ? "dispute.subtitleArc" : "orders.buyerProtectionRecordsKeptOffChain")}
      />
      {disputes.length === 0 ? (
        <section className="app-card">
          <EmptyState icon={Gavel} title={t("orders.noDisputesYet")} compact>
            {t("orders.openADisputeFromTheOrder")}
          </EmptyState>
        </section>
      ) : (
        <div className="space-y-4">
          {disputes.map((d) => (
            <section key={d.id} className="app-card p-5">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <span className={`badge badge-${d.status === "OPEN" ? "warning" : "success"}`}>{t(DISPUTE_STATUS_LABEL[d.status] ?? d.status)}</span>
                <span className="font-[620]">{t(DISPUTE_REASON_LABEL[d.reason] ?? d.reason)}</span>
                <Link href={`/app/orders/${d.order.id}`} className="text-[13px] text-primary hover:underline">
                  {t("orders.order", { number: d.order.number, supplierName: d.order.supplierName })}
                </Link>
                {escrow.has(d.order.id) ? <span className={`badge badge-${ESCROW_TONE[escrow.get(d.order.id)!.state]}`}>{t(ESCROW_LABEL[escrow.get(d.order.id)!.state] ?? escrow.get(d.order.id)!.state)}</span> : null}
              </div>
              <p className="text-[14px]">{d.description}</p>
              <p className="mt-1 text-[12px] text-subtle">{t("orders.opened", { openedAt: fmt.dateTime(d.openedAt) })}</p>
              <ol className="mt-3 space-y-1 text-[12.5px] text-muted">
                {d.timeline.map((e, i) => (
                  <li key={`${e.at}-${i}`}>
                    {fmt.dateTime(e.at)} · {t(DISPUTE_EVENT_LABEL[e.action] ?? e.action)}
                    {e.note ? ` · ${noteText(e.action, e.note)}` : ""}
                  </li>
                ))}
              </ol>
              {d.status === "OPEN" && canResolve ? (
                <div className="mt-4 max-w-md space-y-4 border-t border-line-soft pt-4">
                  {chainConfig() && hasPermission(access, "treasury.manage") ? chainStep(d) : null}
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
