"use client";

import { useI18n } from "@/lib/i18n/client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, ExternalLink, Fingerprint, KeyRound, Loader2, ShieldCheck } from "lucide-react";
import { apiWrite } from "@/lib/client/api";
import { useToast } from "@/components/ui/Toast";

type Challenge = { nonce: string; expiresAt: number; challenge: `0x${string}` };
type Step = "idle" | "passkey" | "circle" | "confirm" | "save";

/** Readable text for WebAuthn and Circle SDK failures. */
function describe(e: unknown): string {
  const name = (e as { name?: string })?.name;
  const msg = String((e as { message?: string })?.message ?? "");
  if (name === "NotAllowedError" || /not allowed|cancel/i.test(msg)) return "common.youCanceledOrThePasskeyPrompt";
  if (name === "InvalidStateError") return "common.thisDeviceAlreadyHasAPasskey";
  if (/entity config/i.test(msg)) return "common.circleHasNoPasskeySettingsFor";
  if (name === "SecurityError" || /rp ?id|domain|origin/i.test(msg)) return "common.circleDoesNotAllowPasskeysOn";
  if (/401|403|unauthori[sz]ed|client key/i.test(msg)) return "common.circleRejectedTheClientKeyCheck";
  return "common.theWalletCouldNotBeCreated";
}

export function CreateOwnerWallet({ storeId, clientKey, clientUrl, usernameBase }: { storeId: string; clientKey: string; clientUrl: string; usernameBase: string }) {
  const { t, fmt } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [step, setStep] = useState<Step>("idle");
  const [error, setError] = useState<string | null>(null);
  const busy = step !== "idle";

  async function run(mode: "register" | "login") {
    setError(null);
    try {
      // Loaded on click only: the SDK is large and must never run on the server.
      const [{ toPasskeyTransport, toWebAuthnCredential, WebAuthnMode, toModularTransport, toCircleSmartAccount }, { createPublicClient }, { toWebAuthnAccount }, { arcTestnet }] =
        await Promise.all([import("@circle-fin/modular-wallets-core"), import("viem"), import("viem/account-abstraction"), import("viem/chains")]);

      // 1. Create (or pick) the passkey through Circle's relying-party service.
      setStep("passkey");
      const credential = await toWebAuthnCredential({
        transport: toPasskeyTransport(clientUrl, clientKey),
        mode: mode === "register" ? WebAuthnMode.Register : WebAuthnMode.Login,
        // the name shown in the device's passkey list; unique per attempt
        ...(mode === "register" ? { username: `${usernameBase}-${Date.now().toString(36)}` } : {}),
      });

      // 2. Ask Circle for the smart-account address on Arc Testnet (counterfactual: nothing is deployed or sent).
      setStep("circle");
      const client = createPublicClient({ chain: arcTestnet, transport: toModularTransport(`${clientUrl}/arcTestnet`, clientKey) });
      const owner = toWebAuthnAccount({ credential, rpId: credential.rpId });
      const account = await toCircleSmartAccount({ client, owner });
      const address = await account.getAddress();

      // 3. Prove to StockAI that this passkey is yours: sign a one-time challenge (no transaction).
      setStep("confirm");
      const ch = await apiWrite<Challenge>("POST", `/api/v1/stores/${storeId}/owner-wallet/challenge`, {}, { key: crypto.randomUUID() });
      if (!ch.ok) throw new Error(fmt.error(ch.error.code), { cause: "api" });
      const signed = await owner.sign({ hash: ch.data.challenge });

      setStep("save");
      const saved = await apiWrite(
        "POST",
        `/api/v1/stores/${storeId}/owner-wallet/link`,
        {
          credentialId: credential.id,
          publicKey: credential.publicKey,
          address,
          nonce: ch.data.nonce,
          expiresAt: ch.data.expiresAt,
          signature: signed.signature,
          webauthn: signed.webauthn,
        },
        { key: crypto.randomUUID() },
      );
      if (!saved.ok) throw new Error(fmt.error(saved.error.code), { cause: "api" });
      toast(t("common.arcTestnetWalletCreated"));
      router.refresh();
    } catch (e) {
      console.error("[owner-wallet]", e);
      setError((e as Error)?.cause === "api" ? (e as Error).message : t(describe(e)));
    } finally {
      setStep("idle");
    }
  }

  const label: Record<Step, string> = {
    idle: t("common.createAWalletWithAPasskey"),
    passkey: t("common.confirmThePasskeyOnYourDevice"),
    circle: t("common.gettingTheWalletAddressFromCircle"),
    confirm: t("common.confirmThePasskeyOnceMoreTo"),
    save: t("common.savingTheWallet"),
  };

  return (
    <div>
      <ol className="space-y-2.5 text-[13px] text-muted">
        <li className="flex gap-2.5">
          <Fingerprint size={16} className="mt-0.5 shrink-0 text-primary" />
          <span>{t("common.theWalletIsProtectedByA")}</span>
        </li>
        <li className="flex gap-2.5">
          <KeyRound size={16} className="mt-0.5 shrink-0 text-primary" />
          <span>{t("common.yourDeviceWillAskTwiceOnce")}</span>
        </li>
        <li className="flex gap-2.5">
          <ShieldCheck size={16} className="mt-0.5 shrink-0 text-primary" />
          <span>{t("common.theWalletIsACircleSmart")}</span>
        </li>
      </ol>
      <p className="hint mt-3">{t("common.turnOnPasskeySyncIcloudKeychain")}</p>
      {error && (
        <p className="alert-error mt-4" role="alert">
          {error}
        </p>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn-primary" onClick={() => run("register")} disabled={busy} aria-busy={busy}>
          {busy ? <Loader2 size={16} className="animate-spin" /> : <Fingerprint size={16} />}
          {label[step]}
        </button>
        {!busy && (
          <button type="button" className="btn btn-quiet" onClick={() => run("login")}>
            {t("common.useMyExistingWalletPasskey")}
          </button>
        )}
      </div>
    </div>
  );
}

export function WalletAddress({ address, explorer }: { address: string; explorer: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked: the address is still selectable */
    }
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <code className="num min-w-0 break-all rounded-md bg-canvas px-2 py-1 text-[12.5px] text-ink ring-1 ring-line-soft">{address}</code>
      <button type="button" className="icon-btn" onClick={copy} aria-label={t("common.copyWalletAddress")} data-tip={copied ? t("common.copied") : t("common.copy")}>
        {copied ? <Check size={16} className="text-success" /> : <Copy size={16} />}
      </button>
      <a className="icon-btn" href={`${explorer}/address/${address}`} target="_blank" rel="noopener noreferrer" aria-label={t("common.viewOnTheArcTestnetExplorer")} data-tip="Explorer">
        <ExternalLink size={16} />
      </a>
    </div>
  );
}
