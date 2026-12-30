"use client";

import { useState } from "react";
import { useRouter } from "@/lib/client/router";
import { Camera, LockKeyhole, TriangleAlert } from "lucide-react";
import { Drawer } from "@/components/ui/Drawer";
import { Form } from "@/components/ui/Form";
import { useToast } from "@/components/ui/Toast";
import { apiUpload, apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { useI18n } from "@/lib/i18n/client";
import { DISPUTE_REASON_LABEL } from "@/lib/i18n/procurement";
import { EVIDENCE_ACCEPT } from "./EvidencePanel";
import { ErrorBox, Labeled } from "./shared";

/**
 * "Something is wrong with this order": what happened, a photo, and what it means for the money. The photo is saved
 * first, because the evidence is frozen when the case opens. No money moves; asking for a decision is a separate step
 * that the owner confirms in their wallet.
 */
export function ReportProblem({ storeId, orderId, heldText, canAsk, tone = "ghost" }: { storeId: string; orderId: string; /** the amount in the vault for this order, already formatted; null when nothing is held */ heldText: string | null; canAsk: boolean; tone?: "ghost" | "primary" }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [photo, setPhoto] = useState<{ id: string; name: string } | null>(null);
  const base = `/api/v1/stores/${storeId}/orders/${orderId}`;

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setError(null);
    const up = await apiUpload<{ id: string; fileName: string }>(storeId, file, { purpose: "EVIDENCE", key: crypto.randomUUID() });
    const saved = up.ok ? await apiWrite("POST", `${base}/proofs`, { kind: "PHOTO", documentId: up.data.id, trackingNumber: null, note: null }, { key: crypto.randomUUID() }) : up;
    setBusy(false);
    e.target.value = "";
    if (!saved.ok) return setError(saved.error);
    setPhoto({ id: crypto.randomUUID(), name: file.name });
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const body = { reason: String(fd.get("reason") ?? "OTHER"), description: String(fd.get("description") ?? "").trim() };
    setBusy(true);
    setError(null);
    const r = await apiWrite("POST", `${base}/disputes`, body, { key: idem.keyFor(JSON.stringify(body)) });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    idem.reset();
    setOpen(false);
    toast(t("report.sent"));
    router.refresh();
  }

  return (
    <>
      <button type="button" className={`btn btn-${tone}`} onClick={() => setOpen(true)}><TriangleAlert size={16} />{t("report.open")}</button>
      <Drawer open={open} onClose={() => setOpen(false)} title={t("report.open")} description={t("report.intro")}>
        <Form onSubmit={onSubmit} noValidate className="space-y-6 pb-6">
          <ErrorBox error={error} />
          <Labeled id="d-reason" label={t("report.what")}>
            <select id="d-reason" name="reason" className="input" defaultValue="SHORT_DELIVERY">
              {Object.entries(DISPUTE_REASON_LABEL).map(([k, v]) => <option key={k} value={k}>{t(v)}</option>)}
            </select>
          </Labeled>
          <Labeled id="d-desc" label={t("report.describe")} hint={t("orders.stateTheQuantityTheTimeAnd")}>
            <textarea id="d-desc" name="description" rows={3} required minLength={5} maxLength={1000} className="input h-auto py-2" />
          </Labeled>
          <div>
            <label htmlFor="d-photo" className="label">{t("report.photo")}</label>
            <input id="d-photo" type="file" accept={EVIDENCE_ACCEPT} capture="environment" className="input" disabled={busy} onChange={onFile} />
            <p className="hint flex items-center gap-1.5"><Camera size={13} />{photo ? t("report.photoSaved", { name: photo.name }) : t("report.photoHint")}</p>
          </div>
          <div className="rounded-xl bg-canvas p-4 text-[13px] leading-relaxed">
            <p className="flex items-center gap-2 font-[600]"><LockKeyhole size={15} />{heldText ? t("report.held", { amount: heldText }) : t("report.notHeld")}</p>
            <p className="mt-1 text-muted">{t(heldText ? (canAsk ? "report.nextAsk" : "report.nextWait") : "report.nextRecord")}</p>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>{t("common.cancel")}</button>
            <button type="submit" className="btn btn-primary" disabled={busy}>{t(busy ? "common.working" : "report.send")}</button>
          </div>
        </Form>
      </Drawer>
    </>
  );
}
