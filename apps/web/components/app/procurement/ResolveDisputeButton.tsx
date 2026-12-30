"use client";

import { useI18n } from "@/lib/i18n/client";
import { useState } from "react";
import { useRouter } from "@/lib/client/router";
import { apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { useToast } from "@/components/ui/Toast";
import { ErrorBox, Labeled } from "./shared";

export function ResolveDisputeButton({ storeId, disputeId, tone = "ghost" }: { tone?: "primary" | "ghost"; storeId: string; disputeId: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function resolve() {
    const body = { resolutionNote: note.trim() };
    setBusy(true);
    setError(null);
    const r = await apiWrite("POST", `/api/v1/stores/${storeId}/disputes/${disputeId}/resolve`, body, { key: idem.keyFor(`${disputeId}:${JSON.stringify(body)}`) });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    idem.reset();
    toast(t("orders.disputeMarkedAsResolved"));
    router.refresh();
  }

  return (
    <div className="space-y-3">
      <ErrorBox error={error} />
      <Labeled id={`res-${disputeId}`} label={t("orders.outcome")}>
        <input id={`res-${disputeId}`} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} className="input" />
      </Labeled>
      <button type="button" className={`btn btn-${tone}`} disabled={busy || note.trim().length < 3} onClick={resolve}>
        {busy ? t("common.saving") : t("orders.markAsResolved")}
      </button>
    </div>
  );
}
