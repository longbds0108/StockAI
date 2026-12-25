"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, LifeBuoy, Loader2 } from "lucide-react";
import { Drawer } from "@/components/ui/Drawer";
import { recoverWallet, registerRecovery, walletErrorKey, WalletError, type OwnerSigner } from "@/lib/client/owner-wallet";
import { useI18n } from "@/lib/i18n/client";

const clean = (s: string) => s.trim().toLowerCase().split(/\s+/).join(" ");
function useWalletError() {
  const { t, fmt } = useI18n();
  return (e: unknown) => {
    console.error("[recovery]", e);
    return e instanceof WalletError && e.api ? fmt.error(e.api.code) : t(walletErrorKey(e));
  };
}

/** Makes the 12 words in the browser, has them typed back, then registers their public address on the chain. */
export function CreateRecovery({ signer }: { signer: OwnerSigner }) {
  const { t } = useI18n();
  const router = useRouter();
  const readable = useWalletError();
  const [open, setOpen] = useState(false);
  const [words, setWords] = useState<string | null>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    const { generateMnemonic, english } = await import("viem/accounts");
    setWords(generateMnemonic(english));
    setTyped(null);
    setError(null);
    setOpen(true);
  }
  async function register() {
    if (!words || clean(typed ?? "") !== words) return setError(t("recovery.retypeWrong"));
    setBusy(true);
    setError(null);
    try {
      await registerRecovery(signer, words);
      close();
      router.refresh();
    } catch (e) {
      setError(readable(e));
    }
    setBusy(false);
  }
  function close() {
    setOpen(false);
    // gone from memory with the drawer: they were never stored anywhere
    setWords(null);
    setTyped(null);
  }
  return (
    <>
      <button type="button" className="btn btn-primary" onClick={start}><LifeBuoy size={16} />{t("recovery.start")}</button>
      <Drawer open={open} onClose={busy ? () => {} : close} title={t("recovery.title")}>
        <div className="space-y-5 pb-6">
          {error && <p role="alert" className="alert-error">{error}</p>}
          {typed === null ? (
            <>
              <p className="text-[14px] leading-relaxed">{t("recovery.write")}</p>
              <ol className="grid grid-cols-2 gap-2 sm:grid-cols-3" data-testid="recovery-words">
                {words?.split(" ").map((w, i) => (
                  <li key={i} className="rounded-lg border border-line-soft px-3 py-2 font-mono text-[14px]"><span className="mr-2 text-[11px] text-subtle">{i + 1}</span>{w}</li>
                ))}
              </ol>
              <div className="flex justify-end"><button type="button" className="btn btn-primary" onClick={() => setTyped("")}>{t("recovery.wrote")}</button></div>
            </>
          ) : (
            <>
              <Words id="recovery-retype" label={t("recovery.retype")} value={typed} onValue={setTyped} disabled={busy} />
              {busy && <p role="status" className="flex items-center gap-2 text-[13.5px] text-muted"><Loader2 size={16} className="animate-spin" />{t("recovery.registering")}</p>}
              <div className="flex justify-end"><button type="button" className="btn btn-primary" disabled={busy || clean(typed).split(" ").length !== 12} onClick={register}>{t("recovery.register")}</button></div>
            </>
          )}
        </div>
      </Drawer>
    </>
  );
}

function Words({ id, label, hint, value, onValue, disabled }: { id: string; label: string; hint?: string; value: string; onValue: (v: string) => void; disabled: boolean }) {
  return (
    <div>
      <label htmlFor={id} className="label">{label}</label>
      {/* no autofill, no spelling service: the words must not leave this page */}
      <textarea id={id} rows={3} className="input font-mono" value={value} disabled={disabled} onChange={(e) => onValue(e.target.value)} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} data-1p-ignore data-lpignore="true" />
      {hint && <p className="hint">{hint}</p>}
    </div>
  );
}

/** Uses the words as if the device were lost. The same form is the drill and the real rescue. */
export function UseRecovery({ signer, recoveryAddress, tested }: { signer: OwnerSigner; recoveryAddress: string; tested: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const readable = useWalletError();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [step, setStep] = useState<"passkey" | "send" | "confirm" | "done" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = step !== null && step !== "done";

  async function run() {
    setError(null);
    const words = clean(text);
    const { mnemonicToAccount } = await import("viem/accounts");
    let address: string;
    try {
      address = mnemonicToAccount(words).address;
    } catch {
      return setError(t("recovery.wordsInvalid"));
    }
    if (address.toLowerCase() !== recoveryAddress.toLowerCase()) return setError(t("recovery.wordsOther"));
    try {
      await recoverWallet(signer, words, `stockai-${signer.storeId.slice(0, 8)}-recovered-${Date.now().toString(36)}`, setStep);
      setText("");
      setStep("done");
      router.refresh();
    } catch (e) {
      setStep(null);
      setError(readable(e));
    }
  }
  const close = () => {
    setOpen(false);
    setText("");
    setStep(null);
    setError(null);
  };
  return (
    <>
      <button type="button" className={`btn ${tested ? "btn-ghost btn-sm" : "btn-primary"}`} onClick={() => setOpen(true)}><LifeBuoy size={16} />{t(tested ? "recovery.lost" : "recovery.tryOut")}</button>
      <Drawer open={open} onClose={busy ? () => {} : close} title={t(tested ? "recovery.lost" : "recovery.tryOut")} description={tested ? undefined : t("recovery.tryOutWhy")}>
        <div className="space-y-5 pb-6">
          {error && <p role="alert" className="alert-error">{error}</p>}
          {step === "done" ? (
            <>
              <p role="status" className="flex items-center gap-2 text-[14px] font-[580]"><CheckCircle2 size={18} className="shrink-0 text-success" />{t("recovery.done")}</p>
              <div className="flex justify-end"><button type="button" className="btn btn-primary" onClick={close}>{t("common.close")}</button></div>
            </>
          ) : (
            <>
              <Words id="recovery-words" label={t("recovery.words")} hint={t("recovery.wordsHint")} value={text} onValue={setText} disabled={busy} />
              {busy && <p role="status" className="flex items-center gap-2 text-[13.5px] text-muted"><Loader2 size={16} className="animate-spin" />{t(`recovery.step.${step}`)}</p>}
              <div className="flex justify-end"><button type="button" className="btn btn-primary" disabled={busy || clean(text).split(" ").length !== 12} onClick={run}>{t("recovery.run")}</button></div>
            </>
          )}
        </div>
      </Drawer>
    </>
  );
}
