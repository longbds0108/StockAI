"use client";

import { useEffect, useState } from "react";
import type { SupplierEscrowDto } from "@/lib/server/services/supplier-escrow";
import { ChainRef } from "@/components/app/chain/Address";
import { useBrowserWallets, useWalletAction, WalletChoice } from "@/components/app/chain/BrowserWallet";
import { apiWrite } from "@/lib/client/api";
import { FAUCET } from "@/lib/links";
import { ESCROW_LABEL, ESCROW_TONE, EVENT_LABEL } from "@/lib/i18n/chain";
import { useI18n } from "@/lib/i18n/client";

/** The supplier's steps on the chain. The contract accepts them from the supplier's own wallet alone. */
export function SupplierEscrow({ first, token, onState }: { first: SupplierEscrowDto; token: string; onState: (state: string) => void }) {
  const { t, fmt } = useI18n();
  const [e, setE] = useState(first);
  const [tracking, setTracking] = useState("");
  const wallets = useBrowserWallets();
  useEffect(() => onState(e.state), [e.state, onState]);
  const [failed, setFailed] = useState<string | null>(null);

  async function refresh() {
    const r = await apiWrite<SupplierEscrowDto>("POST", "/api/v1/supplier-links/chain", {}, { key: crypto.randomUUID(), bearer: token });
    if (r.ok) setE(r.data);
    setFailed(r.ok ? null : r.error.code);
  }
  useEffect(() => {
    // the page shows the stored copy first, then asks the chain once (this also finds an open proposal)
    let current = true;
    void apiWrite<SupplierEscrowDto>("POST", "/api/v1/supplier-links/chain", {}, { key: crypto.randomUUID(), bearer: token }).then((r) => {
      if (current && r.ok) setE(r.data);
    });
    return () => {
      current = false;
    };
  }, [token]);

  const { run, busy, error, setError, status } = useWalletAction({ from: e.supplier, vault: e.vault, factory: e.factory, rpcUrl: e.rpcUrl }, wallets.wallet, refresh);
  const usdc = (v: string) => fmt.money(v, "USDC");
  const id = e.id;
  const can = !busy && wallets.wallet !== null;
  const acts = ["Funded", "Confirmed", "Shipped", "Disputed"].includes(e.state);

  async function ship() {
    await run(async () => {
      const r = await apiWrite<{ proofHash: string }>("POST", "/api/v1/supplier-links/shipment", { trackingNumber: tracking.trim() }, { key: crypto.randomUUID(), bearer: token });
      if (!r.ok) {
        setError(fmt.error(r.error.code));
        return null;
      }
      return { kind: "MARK_SHIPPED", id, proofHash: r.data.proofHash };
    });
  }

  return (
    <section className="app-card space-y-4 p-5" aria-label={t("se.title")}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-[16px] font-[640]">{t("se.title")}</h2>
        <span className={`badge badge-${ESCROW_TONE[e.state] ?? "neutral"}`} data-testid="escrow-state">{t(ESCROW_LABEL[e.state] ?? e.state)}</span>
        <span className="badge badge-warning">{e.local ? "LOCAL TEST" : "ARC TESTNET"}</span>
      </div>
      <p className="num text-[24px] font-[660]">{usdc(e.amountMinor)}</p>
      <p className="text-[14px] leading-relaxed">{next()}</p>
      {(error ?? failed) && <p role="alert" className="alert-error">{error ?? fmt.error(failed!)}</p>}
      {acts && <WalletChoice state={wallets} />}
      {status}
      <div className="flex flex-wrap items-end gap-2">
        {e.proposal?.byBuyer && e.proposal.kind === "CANCEL" && (
          <><p className="w-full text-[13px]">{t("se.cancelAsked")}</p><button type="button" className="btn btn-ghost" disabled={!can} onClick={() => run(() => ({ kind: "ACCEPT_CANCEL", id, nonce: e.proposal!.nonce }))}>{t("se.cancelAccept")}</button></>
        )}
        {e.proposal?.byBuyer && e.proposal.kind === "SETTLEMENT" && (
          <><p className="w-full text-[13px]">{t("se.splitAsked", { amount: usdc(e.proposal.supplierAmount) })}</p><button type="button" className="btn btn-primary" disabled={!can} onClick={() => run(() => ({ kind: "ACCEPT_SETTLEMENT", id, nonce: e.proposal!.nonce, supplierAmount: e.proposal!.supplierAmount }))}>{t("se.splitAccept", { amount: usdc(e.proposal.supplierAmount) })}</button></>
        )}
        {e.state === "Funded" && wallets.wallet && (
          <>
            <button type="button" className="btn btn-primary" disabled={!can} onClick={() => run(() => ({ kind: "CONFIRM_ORDER", id }))}>{t("se.confirm")}</button>
            <button type="button" className="btn btn-ghost" disabled={!can} onClick={() => run(() => ({ kind: "REJECT_ORDER", id }))}>{t("se.reject")}</button>
          </>
        )}
        {e.state === "Confirmed" && wallets.wallet && (
          <>
            <div className="min-w-0 grow">
              <label htmlFor="se-tracking" className="label">{t("se.tracking")}</label>
              <input id="se-tracking" className="input" maxLength={80} value={tracking} aria-describedby="se-tracking-hint" onChange={(x) => setTracking(x.target.value)} />
              <p id="se-tracking-hint" className="hint">{t("se.trackingHint")}</p>
            </div>
            <button type="button" className="btn btn-primary" disabled={!can || tracking.trim().length < 3} onClick={ship}>{t("se.ship")}</button>
          </>
        )}
        {e.state === "Shipped" && e.inspectionOver && (
          <button type="button" className="btn btn-primary" disabled={!can} onClick={() => run(() => ({ kind: "ESCALATE_OVERDUE", id }))}>{t("se.escalate")}</button>
        )}
        {wallets.wallet && (e.state === "Confirmed" || e.state === "Shipped") && (e.proposal && !e.proposal.byBuyer ? <p className="hint w-full">{t("se.cancelSent")}</p> : !e.proposal && (
          <button type="button" className="btn btn-quiet" disabled={!can} onClick={() => run(() => ({ kind: "PROPOSE_CANCEL", id, expiry: Math.floor(Date.now() / 1000) + 7 * 86_400 }))}>{t("se.cancelPropose")}</button>
        ))}
        <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void refresh()}>{t("se.recheck")}</button>
      </div>
      {acts && wallets.wallet && !e.local && <p className="hint">{t("bw.fee")} <a href={FAUCET} target="_blank" rel="noopener noreferrer" className="font-[560] text-primary-deep hover:underline">{t("bw.getFee")}</a></p>}
      <details className="border-t border-line-soft pt-4">
        <summary className="cursor-pointer text-[13px] font-[560] text-muted hover:text-ink">{t("order.transaction")}</summary>
        <p className="mt-3 text-[13px] text-muted">{t(e.local ? "wallet.networkLocal" : "treasury.testMoney")}</p>
        <div className="mt-2 text-[13px]"><span className="text-muted">{t("se.yourWallet")}</span><ChainRef value={e.supplier} explorerUrl={null} /></div>
        <ol className="mt-3 space-y-1.5 text-[13px]">
          {e.evidence.map((v) => <li key={v.id} className="flex flex-wrap items-center gap-x-2"><span className="font-[560]">{t(EVENT_LABEL[v.name] ?? v.name)}</span><span className="text-[12px] text-subtle">{fmt.dateTime(v.at)}</span><ChainRef value={v.txHash} explorerUrl={v.explorerUrl} short /></li>)}
        </ol>
      </details>
    </section>
  );

  function next() {
    switch (e.state) {
      case "Authorized": return t("se.waitFund");
      case "Funded": return `${t("se.lead")} ${t("se.confirmBy", { at: fmt.dateTime(e.confirmationDeadline) })}`;
      case "Confirmed": return t("se.shipBy", { at: fmt.dateTime(e.shippingDeadline) });
      case "Shipped": return e.inspectionOver ? t("se.overdue", { at: fmt.dateTime(e.inspectionDeadline) }) : t("se.waiting", { at: fmt.dateTime(e.inspectionDeadline) });
      case "Disputed": return t("se.disputed");
      case "Settled":
      case "PartiallySettled": return t("se.paid", { amount: usdc(e.releasedMinor) });
      case "Refunded": return t("se.returned");
      default: return t("se.revoked");
    }
  }
}
