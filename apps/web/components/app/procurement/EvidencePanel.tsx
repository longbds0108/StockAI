"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiUpload, apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { useToast } from "@/components/ui/Toast";
import { PROOF_KIND_LABEL } from "@/lib/i18n/procurement";
import { ErrorBox, Labeled, fmtDateTime } from "./shared";

export type EvidenceProof = {
  id: string;
  kind: string;
  documentId: string | null;
  documentSha256: string | null;
  proofHash: string;
  trackingNumber: string | null;
  note: string | null;
  recordedBy: string;
  at: string;
};

/** Accepted evidence types (server checks the content, not the name). Camera capture opens the phone camera. */
export const EVIDENCE_ACCEPT = "image/jpeg,image/png,image/webp,application/pdf";
const FILE_KINDS = ["PHOTO", "DELIVERY_NOTE", "INVOICE"];

/**
 * Delivery evidence for an order: photos, delivery notes, invoices (files) and tracking numbers or notes (text).
 * Files are private and served only to members with order access. Each record keeps the file's SHA-256 and the
 * proof hash, so a later dispute can show exactly what was recorded and when. Nothing here edits an old record.
 */
export function EvidencePanel({
  storeId,
  orderId,
  proofs,
  canRecord,
}: {
  storeId: string;
  orderId: string;
  proofs: EvidenceProof[];
  canRecord: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [file, setFile] = useState<{ id: string; contentType: string; fileName: string } | null>(null);
  const [kind, setKind] = useState("PHOTO");

  const fileUrl = (documentId: string) => `/api/v1/stores/${storeId}/evidence/${documentId}/file`;

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const chosen = e.target.files?.[0];
    if (!chosen) return;
    setBusy("upload");
    setError(null);
    const r = await apiUpload<{ id: string; contentType: string; fileName: string }>(`/api/v1/stores/${storeId}/evidence`, chosen, { key: crypto.randomUUID() });
    setBusy(null);
    e.target.value = "";
    if (!r.ok) return setError(r.error);
    setFile(r.data);
    toast("Đã tải tệp bằng chứng");
  }

  async function onRecord(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // keep the form before the first await: React clears currentTarget after it
    const form = e.currentTarget;
    const fd = new FormData(form);
    const isFile = FILE_KINDS.includes(kind);
    const body = {
      kind,
      documentId: isFile ? (file?.id ?? null) : null,
      trackingNumber: kind === "TRACKING" ? String(fd.get("trackingNumber") ?? "").trim() || null : null,
      note: String(fd.get("note") ?? "").trim() || null,
    };
    setBusy("record");
    setError(null);
    const r = await apiWrite("POST", `/api/v1/stores/${storeId}/orders/${orderId}/proofs`, body, { key: idem.keyFor(JSON.stringify(body)) });
    setBusy(null);
    if (!r.ok) return setError(r.error);
    idem.reset();
    setFile(null);
    form.reset();
    toast("Đã thêm bằng chứng giao hàng");
    router.refresh();
  }

  return (
    <div className="space-y-5">
      <ErrorBox error={error} />
      {canRecord ? (
        <div className="space-y-3">
          <label htmlFor="ev-file" className="label">
            Chụp ảnh hoặc chọn tệp (JPG, PNG, WEBP, PDF)
          </label>
          <input
            id="ev-file"
            type="file"
            accept={EVIDENCE_ACCEPT}
            capture="environment"
            className="input"
            disabled={busy !== null}
            onChange={onFile}
          />
          {busy === "upload" ? <p className="text-[12.5px] text-muted">Đang tải tệp…</p> : null}
          {file ? (
            <p className="text-[12.5px] text-muted">
              Đã chọn: {file.fileName}. Xem trước: <a href={fileUrl(file.id)} target="_blank" rel="noopener" className="underline">mở tệp</a>
            </p>
          ) : null}
          <form onSubmit={onRecord} noValidate className="grid gap-4 sm:grid-cols-3">
            <Labeled id="ev-kind" label="Loại bằng chứng">
              <select id="ev-kind" name="kind" className="input" value={kind} onChange={(e) => setKind(e.target.value)}>
                {Object.entries(PROOF_KIND_LABEL).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </Labeled>
            {kind === "TRACKING" ? (
              <Labeled id="ev-track" label="Mã vận đơn">
                <input id="ev-track" name="trackingNumber" maxLength={80} className="input" />
              </Labeled>
            ) : null}
            <Labeled id="ev-note" label="Ghi chú">
              <input id="ev-note" name="note" maxLength={500} className="input" />
            </Labeled>
            <div className="sm:col-span-3">
              <button type="submit" disabled={busy !== null || (FILE_KINDS.includes(kind) && !file)} className="btn btn-ghost">
                {busy === "record" ? "Đang lưu…" : "Thêm vào hồ sơ giao hàng"}
              </button>
              {FILE_KINDS.includes(kind) && !file ? <p className="mt-2 text-[12px] text-subtle">Chọn tệp trước khi thêm loại này.</p> : null}
            </div>
          </form>
        </div>
      ) : null}

      {proofs.length === 0 ? (
        <p className="text-[13px] text-muted">Chưa có bằng chứng giao hàng.</p>
      ) : (
        <ul className="space-y-3 text-[13px]">
          {proofs.map((p) => (
            <li key={p.id} className="rounded-lg bg-canvas/60 px-3 py-2">
              <div className="font-[580]">{PROOF_KIND_LABEL[p.kind] ?? p.kind}</div>
              <div className="text-muted">
                {p.trackingNumber ? `Mã vận đơn ${p.trackingNumber} · ` : ""}
                {p.note ? `${p.note} · ` : ""}
                ghi lúc {fmtDateTime(p.at)}
              </div>
              {p.documentId ? (
                <div className="mt-1 flex flex-wrap items-center gap-3 text-[12.5px]">
                  <a href={fileUrl(p.documentId)} target="_blank" rel="noopener" className="underline">
                    Xem
                  </a>
                  <a href={fileUrl(p.documentId)} download className="underline">
                    Tải về
                  </a>
                  <span className="font-mono text-subtle" title="SHA-256 của tệp">
                    sha256 {p.documentSha256?.slice(0, 16)}…
                  </span>
                </div>
              ) : null}
              <div className="font-mono text-[11.5px] text-subtle" title="Băm bản ghi bằng chứng (manifest v1)">
                hash bản ghi {p.proofHash.slice(0, 16)}…
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
