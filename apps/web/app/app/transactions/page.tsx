import { getI18n, pageTitle } from "@/lib/i18n/server";
import Link from "@/components/ui/Link";
import { ArrowLeftRight, Banknote } from "lucide-react";
import { ChainRef } from "@/components/app/chain/Address";
import { SyncButton } from "@/components/app/chain/VaultActions";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { Pagination } from "@/components/ui/Pagination";
import { ESCROW_LABEL, ESCROW_TONE, EVENT_LABEL } from "@/lib/i18n/chain";
import { PAYMENT_METHOD_LABEL } from "@/lib/i18n/procurement";
import { getAppContext } from "@/lib/server/active-store";
import { hasPermission, requireStoreAccess, type StoreAccess } from "@/lib/server/permissions/access";
import { listEscrows } from "@/lib/server/services/escrow";
import { listPayments, seesPayments } from "@/lib/server/services/payments";
import { listChainEvents } from "@/lib/server/services/treasury";

export const generateMetadata = pageTitle("transactions.transactionsPageTitle");

export default async function TransactionsPage({ searchParams }: { searchParams: Promise<{ cursor?: string }> }) {
  const { t } = await getI18n();
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "store.read");
  const arc = store.mode === "ARC_TESTNET";
  const sees = arc ? hasPermission(access, "finance.read") || hasPermission(access, "treasury.read") : seesPayments(access);
  return (
    <>
      <PageHeader title={t("common.transactions")} subtitle={t(arc ? "tx.subtitleArc" : "tx.subtitleOff")} meta={arc ? <span className="badge badge-warning">ARC TESTNET</span> : undefined} action={arc && sees ? <SyncButton storeId={store.id} /> : undefined} />
      {!sees ? (
        <div className="app-card"><EmptyState icon={Banknote} title={t("finance.notForYourRole")}>{t("finance.askTheOwner")}</EmptyState></div>
      ) : arc ? <OnChain access={access} cursor={(await searchParams).cursor} /> : <Recorded access={access} />}
    </>
  );
}

async function OnChain({ access, cursor }: { access: StoreAccess; cursor?: string }) {
  const { t, fmt } = await getI18n();
  const [escrows, events] = await Promise.all([listEscrows(access), listChainEvents(access, { limit: 50, before: cursor })]);
  const usdc = (v: string) => fmt.money(v, "USDC");
  return (
    <div className="space-y-5">
      {!cursor && (
        <section className="app-card overflow-hidden" aria-label={t("tx.escrows")}>
          <div className="card-head"><h2 className="card-title">{t("tx.escrows")}</h2></div>
          {escrows.length === 0 ? <p className="px-5 py-5 text-[13px] text-muted sm:px-6">{t("tx.escrowsEmpty")}</p> : (
            <ul className="divide-y divide-line-soft px-5 pb-3 sm:px-6">
              {escrows.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3 text-[13.5px]">
                  <Link href={`/app/orders/${e.orderId}`} className="font-[580] text-primary hover:underline">{e.orderNumber}</Link>
                  <span className={`badge badge-${ESCROW_TONE[e.state] ?? "neutral"}`}>{t(ESCROW_LABEL[e.state] ?? e.state)}</span>
                  <span className="num ml-auto">{usdc(e.amountMinor)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      <section className="app-card overflow-hidden" aria-label={t("tx.events")}>
        <div className="card-head"><h2 className="card-title">{t("tx.events")}</h2></div>
        {events.items.length === 0 ? <EmptyState icon={ArrowLeftRight} title={t("tx.eventsEmpty")} compact>{t("tx.eventsEmptyBody")}</EmptyState> : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className="data-table">
                <thead><tr><th>{t("tx.when")}</th><th>{t("tx.what")}</th><th>{t("tx.order")}</th><th className="text-right">{t("tx.amount")}</th><th>{t("tx.proof")}</th></tr></thead>
                <tbody>
                  {events.items.map((e) => (
                    <tr key={e.id}>
                      <td className="whitespace-nowrap">{fmt.dateTime(e.at)}</td>
                      <td className="font-[560]">{t(EVENT_LABEL[e.name] ?? e.name)}</td>
                      <td>{e.orderId ? <Link className="text-primary hover:underline" href={`/app/orders/${e.orderId}`}>{e.orderNumber}</Link> : "—"}</td>
                      <td className="num text-right">{e.amountMinor ? usdc(e.amountMinor) : "—"}{e.refundedMinor && e.refundedMinor !== "0" && <span className="block text-[12px] text-muted">{t("tx.refunded", { amount: usdc(e.refundedMinor) })}</span>}</td>
                      <td><ChainRef value={e.txHash} explorerUrl={e.explorerUrl} short />{!e.explorerUrl && <span className="text-[11.5px] text-subtle">{t("tx.localProof")}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="divide-y divide-line-soft px-5 md:hidden">
              {events.items.map((e) => (
                <li key={e.id} className="space-y-1 py-3 text-[13px]">
                  <p className="flex justify-between gap-3"><span className="font-[560]">{t(EVENT_LABEL[e.name] ?? e.name)}</span><span className="num">{e.amountMinor ? usdc(e.amountMinor) : ""}</span></p>
                  <p className="text-[12px] text-muted">{fmt.dateTime(e.at)}{e.orderNumber ? ` · ${e.orderNumber}` : ""}</p>
                  <ChainRef value={e.txHash} explorerUrl={e.explorerUrl} short />
                </li>
              ))}
            </ul>
          </>
        )}
        <Pagination basePath="/app/transactions" nextCursor={events.nextCursor} isFirst={!cursor} />
      </section>
    </div>
  );
}

async function Recorded({ access }: { access: StoreAccess }) {
  const { t, fmt } = await getI18n();
  const rows = await listPayments(access);
  return (
    <section className="app-card overflow-hidden" aria-label={t("tx.recorded")}>
      <div className="card-head"><h2 className="card-title">{t("tx.recorded")}</h2><span className="badge badge-neutral">{t("tx.recordedBy")}</span></div>
      {rows.length === 0 ? <EmptyState icon={ArrowLeftRight} title={t("tx.recordedEmpty")} compact>{t("tx.recordedEmptyBody")}</EmptyState> : (
        <ul className="divide-y divide-line-soft px-5 pb-3 sm:px-6">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3 text-[13.5px]">
              <Link href={`/app/orders/${r.orderId}`} className="font-[580] text-primary hover:underline">{r.orderNumber}</Link>
              <span className="text-muted">{fmt.day(r.paidOn)}{r.method ? ` · ${t(PAYMENT_METHOD_LABEL[r.method] ?? r.method)}` : ""}{r.reference ? ` · ${r.reference}` : ""}</span>
              {r.voided && <span className="badge badge-neutral">{t("orders.payTakenBackBadge")}</span>}
              <span className={`num ml-auto ${r.voided ? "text-subtle line-through" : ""}`}>{fmt.money(r.amountMinor, r.currency)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
