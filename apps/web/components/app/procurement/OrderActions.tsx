"use client";

import { useI18n } from "@/lib/i18n/client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { useToast } from "@/components/ui/Toast";
import { ErrorBox } from "./shared";

export type OrderFlags = {
  submit: boolean;
  approve: boolean;
  reject: boolean;
  cancel: boolean;
  dispatch: boolean;
  review: boolean;
  resumeReview: boolean;
  close: boolean;
  revise: boolean;
};

/**
 * Owner and staff transitions. The owner approves exactly the content they read: the server hash is echoed back,
 * and a changed order is refused (APPROVAL_STALE). Every write uses its own Idempotency-Key.
 */
export function OrderActions({
  storeId,
  orderId,
  version,
  revision,
  contentHash,
  flags,
}: {
  storeId: string;
  orderId: string;
  version: number;
  revision: number;
  contentHash: string;
  flags: OrderFlags;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [reason, setReason] = useState("");

  async function run(action: string, method: "POST", url: string, body: unknown, ifMatch?: number, done = t("orders.orderUpdated")) {
    setBusy(action);
    setError(null);
    const r = await apiWrite(method, url, body, { key: idem.keyFor(`${action}:${JSON.stringify(body)}`), ifMatch });
    setBusy(null);
    if (!r.ok) return setError(r.error);
    idem.reset();
    setReason("");
    toast(done);
    router.refresh();
  }

  const base = `/api/v1/stores/${storeId}/orders/${orderId}`;
  const anything = flags.submit || flags.approve || flags.reject || flags.cancel || flags.dispatch || flags.review || flags.resumeReview || flags.close || flags.revise;
  if (!anything) return null;

  return (
    <div className="space-y-4">
      <ErrorBox error={error} />
      <div className="flex flex-wrap gap-2">
        {flags.submit ? (
          <button type="button" className="btn btn-primary" disabled={busy !== null} onClick={() => run("submit", "POST", `${base}/submit`, {}, version, t("orders.submittedForApproval"))}>
            {busy === "submit" ? t("common.sending") : t("orders.submitToTheStoreOwner")}
          </button>
        ) : null}
        {flags.approve ? (
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy !== null}
            onClick={() => run("approve", "POST", `${base}/approve`, { revision, approvedHash: contentHash }, undefined, t("orders.orderApproved"))}
          >
            {busy === "approve" ? t("orders.approving") : t("orders.approveThisOrder")}
          </button>
        ) : null}
        {flags.dispatch ? (
          <button type="button" className="btn btn-ghost" disabled={busy !== null} onClick={() => run("dispatch", "POST", `${base}/dispatch`, {}, undefined, t("orders.markedAsOnTheWay"))}>
            {t("orders.theSupplierHasDispatchedIt")}
          </button>
        ) : null}
        {flags.resumeReview ? (
          <button type="button" className="btn btn-primary" disabled={busy !== null} onClick={() => run("resume", "POST", `${base}/resume`, {}, version, t("orders.receivingReopened"))}>
            {t("orders.reopenReceiving")}
          </button>
        ) : null}
      </div>

      {flags.reject || flags.cancel || flags.close || flags.review || flags.revise ? (
        <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
          <div>
            <label htmlFor="o-reason" className="label">
              {t("orders.reasonRequiredToDeclineCancelOr")}
            </label>
            <input id="o-reason" className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <div className="flex flex-wrap gap-2">
            {flags.reject ? (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy !== null || reason.trim().length < 3}
                onClick={() => run("reject", "POST", `${base}/reject`, { reason: reason.trim() }, undefined, t("orders.orderDeclined"))}
              >
                {t("orders.decline")}
              </button>
            ) : null}
            {flags.cancel ? (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy !== null || reason.trim().length < 3}
                onClick={() => run("cancel", "POST", `${base}/cancel`, { reason: reason.trim() }, version, t("orders.orderCanceled"))}
              >
                {t("orders.cancelOrder")}
              </button>
            ) : null}
            {flags.revise ? (
              <button type="button" className="btn btn-ghost" title={t("order.reviseHint")} disabled={busy !== null || reason.trim().length < 3} onClick={() => run("revise", "POST", `${base}/revise`, { reason: reason.trim() }, version, t("order.revised"))}>
                {t("order.revise")}
              </button>
            ) : null}
            {flags.review ? (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy !== null || reason.trim().length < 3}
                onClick={() => run("review", "POST", `${base}/review`, { reason: reason.trim() }, version, t("orders.theOrderIsUnderReviewNo"))}
              >
                {t("orders.putUnderReview")}
              </button>
            ) : null}
            {flags.close ? (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy !== null}
                onClick={() => run("close", "POST", `${base}/close`, { note: reason.trim() || null }, undefined, t("orders.orderClosedTheMissingQuantityWas"))}
              >
                {t("orders.closeOrderRecordWhatIsMissing")}
              </button>
            ) : null}
          </div>
          {flags.revise ? <p className="hint sm:col-span-2">{t("order.reviseHint")}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
