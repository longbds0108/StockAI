"use client";

import { useState } from "react";
import { useRouter } from "@/lib/client/router";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/Toast";
import { apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { useI18n } from "@/lib/i18n/client";
import type { MessageKey } from "@/lib/i18n/core";
import { ErrorBox, Labeled } from "./shared";

type Act = { label: MessageKey; done: MessageKey; path: string; version?: boolean; /** asked for before the step, and kept in the history */ reason?: "required" | "optional"; hint?: MessageKey; danger?: boolean };
const ACTS = {
  submit: { label: "orders.submitToTheStoreOwner", done: "orders.submittedForApproval", path: "submit", version: true },
  approve: { label: "orders.approveThisOrder", done: "orders.orderApproved", path: "approve" },
  dispatch: { label: "orders.theSupplierHasDispatchedIt", done: "orders.markedAsOnTheWay", path: "dispatch" },
  resume: { label: "orders.reopenReceiving", done: "orders.receivingReopened", path: "resume", version: true },
  reject: { label: "orders.decline", done: "orders.orderDeclined", path: "reject", reason: "required" },
  cancel: { label: "orders.cancelOrder", done: "orders.orderCanceled", path: "cancel", version: true, reason: "required", danger: true },
  revise: { label: "order.revise", done: "order.revised", path: "revise", version: true, reason: "required", hint: "order.reviseHint" },
  review: { label: "orders.putUnderReview", done: "orders.theOrderIsUnderReviewNo", path: "review", version: true, reason: "required", hint: "order.reviewHint" },
  close: { label: "order.complete", done: "orders.orderClosedTheMissingQuantityWas", path: "close", reason: "optional", hint: "order.completeHint" },
} as const satisfies Record<string, Act>;
export type OrderAct = keyof typeof ACTS;

export type OrderRef = { storeId: string; orderId: string; version: number; revision: number; contentHash: string; draft: boolean };

/**
 * One step of an order. The owner approves exactly the content they read: the server's hash is echoed back, and a
 * changed order is refused (APPROVAL_STALE). An owner's own draft is sent and approved with one press; the server still
 * records both steps, and nothing is approved when the hash after sending is not the one on the screen.
 */
export function OrderStep({ order: o, act, tone = "ghost", small }: { order: OrderRef; act: OrderAct; tone?: "primary" | "ghost"; small?: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<ApiError | null>(null);
  const a: Act = ACTS[act];
  const base = `/api/v1/stores/${o.storeId}/orders/${o.orderId}`;

  const send = <T,>(path: string, body: unknown, ifMatch?: number) => apiWrite<T>("POST", `${base}/${path}`, body, { key: idem.keyFor(`${path}:${o.version}:${JSON.stringify(body)}`), ifMatch });

  async function run() {
    setBusy(true);
    setError(null);
    const fail = (e: ApiError) => { setBusy(false); setError(e); router.refresh(); };
    if (act === "approve") {
      if (o.draft) {
        const sent = await send<{ contentHash: string }>("submit", {}, o.version);
        if (!sent.ok) return fail(sent.error);
        if (sent.data.contentHash !== o.contentHash) return fail({ code: "APPROVAL_STALE", message: "" });
      }
      const r = await send("approve", { revision: o.revision, approvedHash: o.contentHash });
      if (!r.ok) return fail(r.error);
    } else {
      const why = reason.trim();
      const r = await send(a.path, a.reason === "required" ? { reason: why } : a.reason === "optional" ? { note: why || null } : {}, a.version ? o.version : undefined);
      if (!r.ok) return fail(r.error);
    }
    setBusy(false);
    idem.reset();
    setAsking(false);
    setReason("");
    toast(t(a.done));
    router.refresh();
  }

  return (
    <>
      <button type="button" className={`btn btn-${tone} ${small ? "btn-sm" : ""}`} disabled={busy} onClick={() => (a.reason ? setAsking(true) : void run())}>
        {busy && !a.reason ? t("common.working") : t(a.label)}
      </button>
      {!a.reason && error && <div className="w-full"><ErrorBox error={error} /></div>}
      {a.reason && (
        <ConfirmDialog open={asking} title={t(a.label)} confirmLabel={t(a.label)} tone={a.danger ? "danger" : "primary"} pending={busy} disabled={a.reason === "required" && reason.trim().length < 3} onConfirm={() => void run()} onCancel={() => { setAsking(false); setError(null); }}>
          <div className="space-y-3">
            {a.hint && <p>{t(a.hint)}</p>}
            <ErrorBox error={error} />
            <Labeled id={`o-reason-${act}`} label={t(a.reason === "required" ? "order.reason" : "order.reasonOptional")}>
              <input id={`o-reason-${act}`} className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
            </Labeled>
          </div>
        </ConfirmDialog>
      )}
    </>
  );
}
