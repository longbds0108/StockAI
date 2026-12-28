"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Loader2, ShieldCheck } from "lucide-react";
import type { Address } from "viem";
import { isUiLanguage, languageOf } from "@stockai/shared";
import { useBrowserWallets, WalletChoice } from "@/components/app/chain/BrowserWallet";
import { apiWrite } from "@/lib/client/api";
import { browserWalletKey, connect, signMessage } from "@/lib/client/browser-wallet";
import { useHashToken } from "@/lib/client/hash-token";
import { I18nProvider, useI18n } from "@/lib/i18n/client";
import { DEFAULT_REGION } from "@/lib/i18n/core";
import { deviceTimeZone } from "@/lib/client/time-zone";

type Request = { storeName: string; supplierName: string; language: string; expiresAt: string; message: string | null };
type Loaded = { token: string; data?: Request; code?: string };

async function load(token: string, address?: string): Promise<{ data?: Request; code?: string }> {
  try {
    const res = await fetch(`/api/v1/supplier-wallet${address ? `?address=${address}` : ""}`, { headers: { authorization: `Bearer ${token}` }, credentials: "omit", cache: "no-store" });
    const json = await res.json().catch(() => null);
    return res.ok && json?.data ? { data: json.data as Request } : { code: (json?.error?.code as string | undefined) ?? "INTERNAL" };
  } catch {
    return { code: "NETWORK" };
  }
}

export function WalletProof() {
  const { t, fmt } = useI18n();
  const token = useHashToken();
  const [state, setState] = useState<Loaded | null>(null);
  useEffect(() => {
    if (token === null) return;
    let current = true;
    void load(token).then((r) => current && setState({ token, ...r }));
    return () => {
      current = false;
    };
  }, [token]);
  if (token === null || state?.token !== token) return <main className="mx-auto max-w-xl px-5 py-16"><p role="status" className="text-[14px] text-muted">{t("sw.opening")}</p></main>;
  if (!state.data) {
    return <main className="mx-auto max-w-xl px-5 py-16"><h1 className="text-[22px] font-[680]">{t("sw.notOpened")}</h1><p role="alert" className="alert-error mt-4">{fmt.error(state.code ?? "INTERNAL")}</p><p className="mt-4 text-[14px] leading-relaxed text-muted">{t("sup.badLink")}</p></main>;
  }
  const language = isUiLanguage(state.data.language) ? state.data.language : languageOf(state.data.language);
  return (
    <I18nProvider region={{ ...DEFAULT_REGION, language, locale: language, timezone: deviceTimeZone() }}>
      <div lang={language}><Proof request={state.data} token={token} /></div>
    </I18nProvider>
  );
}

function Proof({ request, token }: { request: Request; token: string }) {
  const { t, fmt } = useI18n();
  const wallets = useBrowserWallets();
  const [step, setStep] = useState<{ address: Address; message: string } | null>(null);
  const [asked, setAsked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(work: () => Promise<string | void>) {
    setBusy(true);
    setError(null);
    try {
      const code = await work();
      if (code) setError(fmt.error(code));
    } catch (e) {
      const [key, params] = browserWalletKey(e);
      setError(t(key, params));
    }
    setBusy(false);
  }
  const pick = () => run(async () => {
    const address = await connect(wallets.wallet!, asked);
    setAsked(true);
    setStep(null);
    const r = await load(token, address);
    if (!r.data?.message) return r.code ?? "INTERNAL";
    setStep({ address, message: r.data.message });
  });
  const sign = () => run(async () => {
    const signature = await signMessage(wallets.wallet!, step!.address, step!.message);
    const r = await apiWrite("POST", "/api/v1/supplier-wallet", { address: step!.address, signature }, { key: crypto.randomUUID(), bearer: token });
    if (!r.ok) {
      if (r.error.code === "WALLET_ROLE_TAKEN") setStep(null); // signing again with this wallet cannot help
      return r.error.code;
    }
    setDone(true);
  });

  return (
    <main className="mx-auto max-w-xl space-y-6 px-5 py-10">
      <header>
        <span className="badge badge-warning mb-3">ARC TESTNET</span>
        <h1 className="text-[24px] font-[680] tracking-[-0.02em]">{t("sw.title")}</h1>
        <p className="mt-2 text-[14px] leading-relaxed text-muted">{t("sw.intro", { store: request.storeName, supplier: request.supplierName })}</p>
      </header>
      <section className="app-card space-y-4 p-5">
        {done ? (
          <div className="space-y-2">
            <p role="status" className="flex gap-2 text-[14px] font-[560]"><CheckCircle2 size={18} className="mt-0.5 shrink-0 text-success" />{t("sw.done", { store: request.storeName })}</p>
            <p className="pl-[26px] text-[13.5px] leading-relaxed text-muted">{t("sw.doneNext")}</p>
          </div>
        ) : (
          <>
            <p className="flex gap-2 text-[13.5px] leading-relaxed"><ShieldCheck size={17} className="mt-0.5 shrink-0 text-primary" /><span>{t("sw.free")} {t("sw.never")}</span></p>
            {error && <p role="alert" className="alert-error">{error}</p>}
            <WalletChoice state={{ ...wallets, choose: (id) => { wallets.choose(id); setStep(null); setAsked(false); setError(null); } }} />
            {step && (
              <>
                <div><p className="label">{t("sw.address")}</p><code className="block break-all rounded-lg bg-canvas px-3 py-2 text-[13px]">{step.address}</code></div>
                <details><summary className="cursor-pointer text-[13px] font-[560] text-muted">{t("sw.message")}</summary><pre className="mt-2 whitespace-pre-wrap break-words rounded-lg bg-canvas px-3 py-2 text-[12px] leading-relaxed">{step.message}</pre></details>
              </>
            )}
            {wallets.wallet && <div className="flex flex-wrap items-center gap-3">
              {step && <button type="button" className="btn btn-primary" disabled={busy} onClick={sign}>{t("sw.sign")}</button>}
              <button type="button" className={`btn ${step ? "btn-quiet" : "btn-primary"}`} disabled={busy || !wallets.wallet} onClick={pick}>{t(asked ? "bw.other" : "bw.connect")}</button>
              {busy && <span role="status" className="flex items-center gap-2 text-[13px] text-muted"><Loader2 size={16} className="animate-spin" />{t("sw.busy")}</span>}
            </div>}
          </>
        )}
      </section>
      <p className="text-[12px] text-subtle">{t("sw.expires", { at: fmt.dateTime(request.expiresAt) })}</p>
    </main>
  );
}
