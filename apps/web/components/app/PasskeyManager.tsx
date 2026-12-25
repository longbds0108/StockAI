"use client";

import { useI18n } from "@/lib/i18n/client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Fingerprint, KeyRound, Plus, Trash2 } from "lucide-react";
import { signIn } from "next-auth/webauthn";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/Toast";

export type PasskeyItem = { id: string; deviceType: string; backedUp: boolean; createdAt: string; createdLabel: string };

export function PasskeyManager({ passkeys, remove }: { passkeys: PasskeyItem[]; remove: (id: string) => Promise<void> }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<PasskeyItem | null>(null);

  async function add() {
    setPending(true);
    setError(null);
    try {
      const res = await signIn("passkey", { action: "register", redirect: false });
      if (res?.ok && !res.error) {
        toast(t("common.passkeyAdded"));
        router.refresh();
      } else setError(t("common.thePasskeyCouldNotBeAdded"));
    } catch (e) {
      const name = (e as { name?: string })?.name;
      setError(name === "NotAllowedError" || name === "AbortError" ? t("common.addingThePasskeyWasCanceled") : name === "InvalidStateError" ? t("common.thisDeviceAlreadyHasAPasskey2") : t("common.thePasskeyCouldNotBeAdded"));
    } finally {
      setPending(false);
    }
  }

  return (
    <div>
      {passkeys.length === 0 ? (
        <div className="flex items-start gap-3 rounded-xl bg-canvas p-4 ring-1 ring-line-soft">
          <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white text-primary ring-1 ring-line-soft">
            <Fingerprint size={18} />
          </span>
          <p className="text-[13px] leading-relaxed text-muted">
            {t("common.noPasskeysYetAddOneTo")}
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-line-soft rounded-xl ring-1 ring-line-soft">
          {passkeys.map((p, i) => (
            <li key={p.id} className="flex items-center gap-3 px-4 py-3">
              <KeyRound size={17} className="shrink-0 text-muted" />
              <div className="min-w-0 flex-1">
                <p className="text-[13.5px] font-[580]">{t("common.passkey", { value: i + 1 })}</p>
                <p className="text-[12px] text-subtle">
                  {t("common.added2", { createdLabel: p.createdLabel, value: p.backedUp ? t("common.syncedBetweenDevices") : t("common.onOneDeviceOnly") })}
                </p>
              </div>
              <button type="button" onClick={() => setConfirm(p)} className="icon-btn" aria-label={t("common.deletePasskey", { value: i + 1 })}>
                <Trash2 size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" className="alert-error mt-3">{error}</p>}
      <button type="button" onClick={add} disabled={pending} className="btn btn-ghost mt-4">
        <Plus size={16} /> {pending ? t("common.waitingForYourDevice") : t("common.addPasskey")}
      </button>
      <ConfirmDialog
        open={!!confirm}
        tone="danger"
        title={t("common.deleteThisPasskey")}
        confirmLabel={t("common.deletePasskey2")}
        pending={pending}
        onCancel={() => setConfirm(null)}
        onConfirm={async () => {
          const p = confirm!;
          setConfirm(null);
          setPending(true);
          await remove(p.id);
          setPending(false);
          toast(t("common.passkeyDeleted"));
          router.refresh();
        }}
      >
        {t("common.youWillNoLongerBeAble")}
      </ConfirmDialog>
    </div>
  );
}
