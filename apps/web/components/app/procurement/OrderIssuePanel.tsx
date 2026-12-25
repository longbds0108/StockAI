"use client";

import { useI18n } from "@/lib/i18n/client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { Form } from "@/components/ui/Form";
import { useToast } from "@/components/ui/Toast";
import { DISPUTE_REASON_LABEL } from "@/lib/i18n/procurement";
import { ErrorBox, Labeled } from "./shared";

/** Opens a buyer-protection case off-chain (ADR-001). No funds move; the escrow port is disabled. */
export function OpenDisputeForm({ storeId, orderId }: { storeId: string; orderId: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const body = { reason: String(fd.get("reason") ?? "OTHER"), description: String(fd.get("description") ?? "").trim() };
    setBusy(true);
    setError(null);
    const r = await apiWrite("POST", `/api/v1/stores/${storeId}/orders/${orderId}/disputes`, body, { key: idem.keyFor(JSON.stringify(body)) });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    idem.reset();
    toast(t("orders.disputeOpened"));
    router.refresh();
  }

  return (
    <Form onSubmit={onSubmit} noValidate className="grid gap-4 sm:grid-cols-2">
      <ErrorBox error={error} />
      <Labeled id="d-reason" label={t("common.reason")}>
        <select id="d-reason" name="reason" className="input" defaultValue="SHORT_DELIVERY">
          {Object.entries(DISPUTE_REASON_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {t(v)}
            </option>
          ))}
        </select>
      </Labeled>
      <Labeled id="d-desc" label={t("orders.description")} hint={t("orders.stateTheQuantityTheTimeAnd")}>
        <input id="d-desc" name="description" required minLength={5} maxLength={1000} className="input" />
      </Labeled>
      <div className="sm:col-span-2">
        <button type="submit" disabled={busy} className="btn btn-ghost">
          {busy ? t("orders.opening") : t("common.openADispute")}
        </button>
      </div>
    </Form>
  );
}
