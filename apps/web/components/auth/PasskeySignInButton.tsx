"use client";

import { useI18n } from "@/lib/i18n/client";
import { useState, useSyncExternalStore } from "react";
import { KeyRound } from "lucide-react";
import { signIn } from "next-auth/webauthn";

const noop = () => () => {};
const hasWebAuthn = () => typeof window !== "undefined" && typeof window.PublicKeyCredential === "function";

export function PasskeySignInButton() {
  const { t } = useI18n();
  const supported = useSyncExternalStore(noop, hasWebAuthn, () => true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function go() {
    setPending(true);
    setError(null);
    try {
      const res = await signIn("passkey", { action: "authenticate", redirectTo: "/app", redirect: false });
      if (res?.ok && !res.error) {
        window.location.href = res.url ?? "/app";
        return;
      }
      setError(t("auth.passkeySignInFailedTryAgain"));
    } catch (e) {
      const name = (e as { name?: string })?.name;
      setError(
        name === "NotAllowedError" || name === "AbortError"
          ? t("auth.canceledOrThisDeviceHasNo")
          : t("auth.passkeySignInFailedTryAgain"),
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <div>
      <button type="button" onClick={go} disabled={!supported || pending} className="btn btn-ghost w-full">
        <KeyRound size={17} /> {pending ? t("auth.waitingForThePasskey") : t("auth.signInWithAPasskey")}
      </button>
      {!supported && <p className="hint text-center">{t("auth.thisBrowserDoesNotSupportPasskeys")}</p>}
      {error && (
        <p role="alert" className="field-error text-center">
          {error}
        </p>
      )}
    </div>
  );
}
