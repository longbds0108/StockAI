"use client";

import { useEffect, useState } from "react";
import type { viewCase } from "@/lib/server/services/resolver";
import { ChainRef } from "@/components/app/chain/Address";
import { useBrowserWallets, useWalletAction, WalletChoice } from "@/components/app/chain/BrowserWallet";
import { AmountInput } from "@/components/app/finance/AmountInput";
import { apiWrite } from "@/lib/client/api";
import { useHashToken } from "@/lib/client/hash-token";
import { ESCROW_LABEL, ESCROW_TONE, EVENT_LABEL } from "@/lib/i18n/chain";
import { deviceTimeZone } from "@/lib/client/time-zone";
import { I18nProvider, useI18n } from "@/lib/i18n/client";
import { DEFAULT_REGION } from "@/lib/i18n/core";
import { DISPUTE_REASON_LABEL, PROOF_KIND_LABEL } from "@/lib/i18n/procurement";

type Case = Awaited<ReturnType<typeof viewCase>>;
type Loaded = { token: string; data?: Case; code?: string };

export function ResolverCase() {
  const { t, fmt, language } = useI18n();
  const token = useHashToken();
  const [state, setState] = useState<Loaded | null>(null);
  useEffect(() => {
    if (token === null) return;
    let current = true;
    void (async () => {
      let next: Loaded;
      try {
        const res = await fetch("/api/v1/resolver", { headers: { authorization: `Bearer ${token}` }, credentials: "omit", cache: "no-store" });
        const json = await res.json().catch(() => null);
        next = res.ok && json?.data ? { token, data: json.data as Case } : { token, code: (json?.error?.code as string | undefined) ?? "INTERNAL" };
      } catch {
        next = { token, code: "NETWORK" };
      }
      if (current) setState(next);
    })();
    return () => {
      current = false;
    };
  }, [token]);
  if (token === null || state?.token !== token) return <main className="mx-auto max-w-xl px-5 py-16"><p role="status" className="text-[14px] text-muted">{t("sw.opening")}</p></main>;
  if (!state.data) return <main className="mx-auto max-w-xl px-5 py-16"><h1 className="text-[22px] font-[680]">{t("sw.notOpened")}</h1><p role="alert" className="alert-error mt-4">{fmt.error(state.code ?? "INTERNAL")}</p></main>;
  // loaded in the browser only, so the reader's own clock can be used
  return <I18nProvider region={{ ...DEFAULT_REGION, language, locale: language, timezone: deviceTimeZone() }}><View first={state.data} token={token} /></I18nProvider>;
}

function View({ first, token }: { first: Case; token: string }) {
  const { t, fmt } = useI18n();
  const [c, setC] = useState(first);
  const e = c.escrow;
  return (
    <main className="mx-auto max-w-2xl space-y-6 px-5 py-10">
      <header>
        <div className="mb-3 flex flex-wrap gap-2"><span className="badge badge-warning">{e?.local ? "LOCAL TEST" : "ARC TESTNET"}</span>{e && <span className={`badge badge-${ESCROW_TONE[e.state] ?? "neutral"}`} data-testid="escrow-state">{t(ESCROW_LABEL[e.state] ?? e.state)}</span>}</div>
        <h1 className="text-[24px] font-[680] tracking-[-0.02em]">{t("rs.title", { number: c.number })}</h1>
        <p className="mt-1 text-[14px] text-muted">{t("rs.parties", { store: c.storeName, supplier: c.supplierName })}</p>
        <p className="mt-3 text-[13.5px] leading-relaxed">{t("rs.role")}</p>
      </header>
      <section className="app-card space-y-3 p-5">
        <h2 className="text-[15px] font-[640]">{t("rs.claim")}</h2>
        <p className="text-[13.5px]"><b className="font-[600]">{t(DISPUTE_REASON_LABEL[c.reason] ?? c.reason)}.</b> {c.description}</p>
        <h3 className="border-t border-line-soft pt-3 text-[14px] font-[620]">{t("rs.goods")}</h3>
        <ul className="space-y-1 text-[13.5px]">{c.lines.map((l, i) => <li key={i} className="flex justify-between gap-4"><span>{l.productName}</span><span className="num text-muted">{t("rs.arrived", { received: l.qtyReceived, ordered: l.qtyOrdered })} {fmt.unit(l.baseUnit)}</span></li>)}</ul>
        <h3 className="border-t border-line-soft pt-3 text-[14px] font-[620]">{t("rs.evidence")}</h3>
        {c.proofs.length === 0 ? <p className="text-[13px] text-muted">{t("rs.evidenceNone")}</p> : (
          <>
            <p className="hint">{t("rs.evidenceNote")}</p>
            <ul className="space-y-2 text-[13px]">{c.proofs.map((p, i) => <li key={i}>{t(PROOF_KIND_LABEL[p.kind] ?? p.kind)} · {fmt.dateTime(p.at)}{p.trackingNumber ? ` · ${p.trackingNumber}` : ""}{p.note ? ` · ${p.note}` : ""}{p.documentSha256 && <code className="block break-all text-[11.5px] text-subtle">{p.documentSha256}</code>}</li>)}</ul>
          </>
        )}
        {c.evidenceHash && <p className="text-[12px] text-subtle">{t("rs.fingerprint")}: <code className="break-all">{c.evidenceHash}</code></p>}
      </section>
      {!e || !c.resolver ? <p className="app-card p-5 text-[13.5px]">{t("rs.notOnChain")}</p> : (
        <>
          {e.state === "Disputed" ? <Decide c={c} escrow={e} resolver={c.resolver} token={token} onChange={setC} /> : <p className="app-card p-5 text-[13.5px]" role="status">{t(["Settled", "PartiallySettled", "Refunded"].includes(e.state) ? "rs.ended" : "rs.notOnChain")}</p>}
          <section className="app-card p-5">
            <h2 className="mb-3 text-[15px] font-[640]">{t("escrow.evidence")}</h2>
            <ol className="space-y-1.5 text-[13px]">{e.evidence.map((v) => <li key={v.id} className="flex flex-wrap items-center gap-x-2"><span className="font-[560]">{t(EVENT_LABEL[v.name] ?? v.name)}</span><span className="text-[12px] text-subtle">{fmt.dateTime(v.at)}</span><ChainRef value={v.txHash} explorerUrl={v.explorerUrl} short /></li>)}</ol>
          </section>
        </>
      )}
    </main>
  );
}

function Decide({ c, escrow: e, resolver, token, onChange }: { c: Case; escrow: NonNullable<Case["escrow"]>; resolver: string; token: string; onChange: (c: Case) => void }) {
  const { t, fmt } = useI18n();
  const wallets = useBrowserWallets();
  const [text, setText] = useState("");
  const [reason, setReason] = useState("");
  const minor = fmt.parseMoney(text, "USDC");
  const valid = minor !== null && BigInt(minor) <= BigInt(e.amountMinor);
  async function refresh() {
    const r = await apiWrite<Case>("PUT", "/api/v1/resolver", {}, { key: crypto.randomUUID(), bearer: token });
    if (r.ok) onChange(r.data);
  }
  const { run, busy, error, setError, status } = useWalletAction({ from: resolver, vault: e.vault, factory: e.factory, rpcUrl: e.rpcUrl }, wallets.wallet, refresh);
  const decide = () => run(async () => {
    const r = await apiWrite<{ decisionHash: string; supplierAmountMinor: string }>("POST", "/api/v1/resolver", { supplierAmountMinor: minor, reason: reason.trim() }, { key: crypto.randomUUID(), bearer: token });
    if (!r.ok) {
      setError(fmt.error(r.error.code));
      return null;
    }
    return { kind: "RESOLVE_DISPUTE", id: e.id, supplierAmount: r.data.supplierAmountMinor, decisionHash: r.data.decisionHash };
  });
  return (
    <section className="app-card space-y-4 p-5" aria-label={t("rs.decide")}>
      <p className="flex justify-between gap-4 text-[13.5px]"><span className="text-muted">{t("chain.escrow.Funded")}</span><span className="num font-[620]">{fmt.money(e.amountMinor, "USDC")}</span></p>
      <AmountInput id="rs-amount" label={t("rs.supplierGets")} hint={valid ? t("rs.buyerGets", { amount: fmt.money((BigInt(e.amountMinor) - BigInt(minor!)).toString(), "USDC") }) : undefined} value={text} onValue={setText} />
      <div>
        <label htmlFor="rs-reason" className="label">{t("rs.reason")}</label>
        <textarea id="rs-reason" rows={4} maxLength={1000} className="input" value={reason} onChange={(x) => setReason(x.target.value)} />
        <p className="hint">{t("rs.reasonHint")}</p>
      </div>
      <WalletChoice state={wallets} />
      {error && <p role="alert" className="alert-error">{error}</p>}
      {status}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn-danger" disabled={busy || !wallets.wallet || !valid || reason.trim().length < 10} onClick={decide}>{t("rs.decide")}</button>
        <span className="text-[12.5px] text-muted">{t("rs.final")}</span>
      </div>
      <p className="hint">{c.storeName}: <code className="break-all">{resolver}</code></p>
    </section>
  );
}
