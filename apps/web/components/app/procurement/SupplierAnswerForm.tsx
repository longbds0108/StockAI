"use client";

import { useI18n } from "@/lib/i18n/client";
import { useState } from "react";
import { apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { ErrorBox } from "./shared";

/** The supplier's own answer on the public page. One answer per link: the server returns the first answer on repeat. */
export function SupplierAnswerForm({ token }: { token: string }) {
  const { t } = useI18n();
  const idem = useIdempotencyKey();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"CONFIRMED" | "REJECTED" | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [done, setDone] = useState<{ decision: string; replayed: boolean } | null>(null);

  async function answer(decision: "CONFIRMED" | "REJECTED") {
    const body = { decision, note: note.trim() || null };
    setBusy(decision);
    setError(null);
    const r = await apiWrite<{ decision: string; replayed: boolean }>("POST", "/api/v1/supplier-links", body, { key: idem.keyFor(`${decision}:${JSON.stringify(body)}`), bearer: token });
    setBusy(null);
    if (!r.ok) return setError(r.error);
    setDone(r.data);
  }

  if (done) {
    return (
      <p role="status" className="rounded-xl bg-primary-light p-4 text-[14px]">
        {done.decision === "CONFIRMED" ? t("orders.thankYouYouConfirmedThisOrder") : t("orders.youDeclinedThisOrder")}
        {done.replayed ? t("orders.yourEarlierAnswerStillStands") : null}
      </p>
    );
  }
  return (
    <div className="space-y-4">
      <ErrorBox error={error} />
      <div>
        <label htmlFor="sup-note" className="label">
          {t("orders.noteOptional")}
        </label>
        <textarea id="sup-note" rows={3} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} className="input" />
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <button type="button" className="btn btn-primary" disabled={busy !== null} onClick={() => answer("CONFIRMED")}>
          {busy === "CONFIRMED" ? t("common.sending") : t("common.confirmOrder")}
        </button>
        <button type="button" className="btn btn-ghost" disabled={busy !== null} onClick={() => answer("REJECTED")}>
          {busy === "REJECTED" ? t("common.sending") : t("orders.declineThisOrder")}
        </button>
      </div>
      <p className="hint">{t("orders.youCanAnswerOnlyOnceThe")}</p>
    </div>
  );
}
