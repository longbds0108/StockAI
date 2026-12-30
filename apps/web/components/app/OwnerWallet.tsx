"use client";

import { useState } from "react";
import { useRouter } from "@/lib/client/router";
import { Loader2, MailCheck, ShieldCheck, Wallet } from "lucide-react";
import { useToast } from "@/components/ui/Toast";
import { openWallet, WalletError, walletErrorKey, type WalletAccess } from "@/lib/client/owner-wallet";
import { useI18n } from "@/lib/i18n/client";

/** Creates the store's wallet, or finds the one this email already has. Sends no transaction. */
export function CreateOwnerWallet({ access, email }: { access: WalletAccess; email: string }) {
  const { t, fmt } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [step, setStep] = useState<"idle" | "code" | "create">("idle");
  const [error, setError] = useState<string | null>(null);
  const busy = step !== "idle";

  async function run() {
    setError(null);
    setStep("code");
    try {
      await openWallet(access, setStep);
      toast(t("common.arcTestnetWalletCreated"));
      router.refresh();
    } catch (e) {
      setError(e instanceof WalletError && e.api ? fmt.error(e.api.code) : t(walletErrorKey(e)));
    }
    setStep("idle");
  }

  return (
    <div>
      <ol className="space-y-2.5 text-[13px] text-muted">
        <li className="flex gap-2.5"><MailCheck size={16} className="mt-0.5 shrink-0 text-primary" /><span className="min-w-0 break-words">{t("wallet.createCode", { email })}</span></li>
        <li className="flex gap-2.5"><Wallet size={16} className="mt-0.5 shrink-0 text-primary" /><span>{t("wallet.createFind")}</span></li>
        <li className="flex gap-2.5"><ShieldCheck size={16} className="mt-0.5 shrink-0 text-primary" /><span>{t("wallet.createHold")}</span></li>
      </ol>
      <p className="hint mt-3">{t("wallet.emailIsKey")}</p>
      {error && <p className="alert-error mt-4" role="alert">{error}</p>}
      <button type="button" className="btn btn-primary mt-4" onClick={run} disabled={busy} aria-busy={busy}>
        {busy ? <Loader2 size={16} className="animate-spin" /> : <MailCheck size={16} />}
        {t(step === "idle" ? "wallet.createButton" : step === "code" ? "wallet.opening" : "wallet.creatingShort")}
      </button>
      {busy && <p role="status" className="mt-3 text-[13px] leading-relaxed">{t(step === "code" ? "wallet.waitingForCode" : "wallet.creating")}</p>}
    </div>
  );
}
