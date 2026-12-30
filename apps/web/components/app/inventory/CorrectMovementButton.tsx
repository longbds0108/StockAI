"use client";

import { useI18n } from "@/lib/i18n/client";
import { useState } from "react";
import { useRouter } from "@/lib/client/router";
import { Undo2 } from "lucide-react";
import { Form } from "@/components/ui/Form";
import { Drawer } from "@/components/ui/Drawer";
import { useToast } from "@/components/ui/Toast";
import { apiWrite, useIdempotencyKey } from "@/lib/client/api";

/**
 * Reverses one ledger row with a compensating entry. The original row stays in the history.
 * With `countedSince` it explains why the row can no longer be reversed and what to do instead.
 */
export function CorrectMovementButton({ storeId, movementId, label, delta, unit, countedSince }: { storeId: string; movementId: string; label: string; delta: number; unit: string; countedSince?: { countedQty: number; countedAt: string } }) {
  const { t, fmt } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (reason.trim().length < 3) return setError(t("inventory.enterAReasonAtLeast3"));
    setPending(true);
    setError(null);
    const body = { reason: reason.trim() };
    const r = await apiWrite("POST", `/api/v1/stores/${storeId}/inventory/movements/${movementId}/correct`, body, { key: idem.keyFor(JSON.stringify(body)) });
    setPending(false);
    if (!r.ok) return setError(fmt.error(r.error.code));
    toast(t("inventory.correctionRecorded"));
    setOpen(false);
    router.refresh();
  }

  return (
    <>
      <button type="button" className="btn btn-quiet btn-sm" onClick={() => setOpen(true)}>
        <Undo2 size={14} />{" "}{t("common.correct")}
      </button>
      <Drawer open={open} onClose={() => setOpen(false)} title={t("inventory.correctAMovement")} description={countedSince ? undefined : t("inventory.recordsAReversingLineTheOriginal")} width="max-w-[440px]">
        {countedSince ? (
          <div className="alert-info" role="status">
            <div>
              <p className="font-[600]">{t("inventory.countedSince", { qty: fmt.qty(countedSince.countedQty), unit, at: fmt.dateTime(countedSince.countedAt) })}</p>
              <p className="mt-1">{t("inventory.countedSinceHelp")}</p>
            </div>
          </div>
        ) : (
          <Form onSubmit={submit} className="space-y-5" noValidate>
            <div className="rounded-lg bg-canvas p-4 text-[13px] ring-1 ring-line-soft">
              <p className="text-muted">{t("inventory.lineToReverse")}</p>
              <p className="mt-0.5 font-[600] text-ink">
                {label}: <span className="num">{delta > 0 ? "+" : ""}{fmt.qty(delta)}</span> {unit}
              </p>
              <p className="mt-1 text-muted">
                {t("inventory.theCorrectionLineWillBe")}{" "}<span className="num font-[600] text-ink">{-delta > 0 ? "+" : ""}{fmt.qty(-delta)}</span> {unit}.
              </p>
            </div>
            <div>
              <label htmlFor="corr-reason" className="label">{t("common.reason")}</label>
              <input id="corr-reason" className="input" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("inventory.exampleEntered480InsteadOf48")} data-autofocus />
            </div>
            {error && <p className="alert-error" role="alert">{error}</p>}
            <button type="submit" className="btn btn-primary w-full" disabled={pending}>{pending ? t("common.saving") : t("inventory.recordCorrection")}</button>
          </Form>
        )}
      </Drawer>
    </>
  );
}
