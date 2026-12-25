"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import type { VaultAction } from "@stockai/chain";
import { browserWalletKey, findWallets, sendAction, type BrowserWallet } from "@/lib/client/browser-wallet";
import { useI18n } from "@/lib/i18n/client";

/** The wallets this browser offers. Null while looking. */
export function useBrowserWallets() {
  const [wallets, setWallets] = useState<BrowserWallet[] | null>(null);
  const [chosen, setChosen] = useState("");
  useEffect(() => {
    let current = true;
    void findWallets().then((w) => current && setWallets(w));
    return () => {
      current = false;
    };
  }, []);
  return { wallets, wallet: wallets?.find((w) => w.id === chosen) ?? wallets?.[0] ?? null, choose: setChosen };
}

export function WalletChoice({ state }: { state: ReturnType<typeof useBrowserWallets> }) {
  const { t } = useI18n();
  if (state.wallets?.length === 0) return <p className="rounded-lg bg-canvas px-4 py-3 text-[13px] text-muted">{t("bw.none")}</p>;
  if (!state.wallets || state.wallets.length < 2) return null;
  return (
    <div>
      <label htmlFor="browser-wallet" className="label">{t("bw.choose")}</label>
      <select id="browser-wallet" className="input" value={state.wallet?.id} onChange={(e) => state.choose(e.target.value)}>
        {state.wallets.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
      </select>
    </div>
  );
}

/** Runs one action from the browser wallet, then lets the page read the new state from the server. */
export function useWalletAction(target: { from: string; vault: string; factory: string; rpcUrl: string }, wallet: BrowserWallet | null, refresh: () => Promise<void>) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(make: () => VaultAction | Promise<VaultAction | null>) {
    if (!wallet) return;
    setBusy(true);
    setError(null);
    try {
      const action = await make();
      if (action) await sendAction(wallet, { ...target, action });
    } catch (e) {
      console.error("[browser-wallet]", e);
      const [key, params] = browserWalletKey(e);
      setError(t(key, params));
    }
    await refresh().catch(() => {});
    setBusy(false);
  }
  const status = busy ? <p role="status" className="flex items-center gap-2 text-[13px] text-muted"><Loader2 size={15} className="animate-spin" />{t("bw.working")}</p> : null;
  return { run, busy, error, setError, status };
}
