"use client";

import { useI18n } from "@/lib/i18n/client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Camera, FileUp, Loader2 } from "lucide-react";
import { apiUpload } from "@/lib/client/api";
import { FILE_REJECT_LABEL } from "@/lib/i18n/labels";

const ACCEPT = "image/jpeg,image/png,image/webp,application/pdf,.pdf,.jpg,.jpeg,.png,.webp";
const MAX_BYTES = 10 * 1024 * 1024;

type UploadError = { message: string; existingId?: string };

/**
 * Upload an invoice: drag & drop or file picker on desktop, camera on phones (capture="environment").
 * The server checks the real file type; the browser's type and the name are only hints.
 */
export function UploadDocument({ storeId }: { storeId: string }) {
  const { t, fmt } = useI18n();
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<UploadError | null>(null);

  async function send(file: File | undefined, source: "UPLOAD" | "CAMERA") {
    if (!file || pending) return;
    setError(null);
    if (file.size > MAX_BYTES) return setError({ message: t(FILE_REJECT_LABEL.TOO_LARGE!) });
    setPending(true);
    const r = await apiUpload<{ id: string }>(storeId, file, { purpose: "INVOICE", key: crypto.randomUUID(), fields: { source } });
    if (r.ok) router.push(`/app/documents/${r.data.id}`);
    else {
      const details = Array.isArray(r.error.details) ? undefined : r.error.details;
      const reason = details?.reason;
      setError({
        message: reason && FILE_REJECT_LABEL[reason] ? t(FILE_REJECT_LABEL[reason]!) : fmt.error(r.error.code),
        existingId: r.error.code === "DOCUMENT_DUPLICATE" ? details?.documentId : undefined,
      });
    }
    setPending(false);
    if (fileInput.current) fileInput.current.value = "";
    if (cameraInput.current) cameraInput.current.value = "";
  }

  // a file chosen before hydration fires no React onChange
  useEffect(() => {
    const f = fileInput.current?.files?.[0];
    if (f) void send(f, "UPLOAD");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once on mount
  }, []);

  return (
    <section className="app-card p-5" aria-label={t("documents.uploadDocument")}>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void send(e.dataTransfer.files?.[0], "UPLOAD");
        }}
        aria-busy={pending}
        className={`flex flex-col items-center gap-3 rounded-xl border-[1.5px] border-dashed px-4 py-7 text-center transition-colors ${dragging ? "border-primary bg-primary-light/50" : "border-line"}`}
      >
        <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-primary-light text-primary">
          {pending ? <Loader2 size={20} className="animate-spin" aria-hidden /> : <FileUp size={20} aria-hidden />}
        </span>
        <div>
          <p className="text-[14px] font-[600] text-ink">{pending ? t("documents.uploading") : t("documents.uploadAPurchaseInvoice")}</p>
          <p className="mt-0.5 text-[12.5px] text-muted">{t("documents.jpgPngWebpImageOrPdf")}</p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => cameraInput.current?.click()}>
            <Camera size={16} />{" "}{t("documents.photographInvoice")}
          </button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => fileInput.current?.click()}>
            <FileUp size={16} />{" "}{t("documents.chooseImageOrPdf")}
          </button>
        </div>
        <label htmlFor="doc-file" className="sr-only">{t("documents.chooseADocumentFile")}</label>
        <input ref={fileInput} id="doc-file" type="file" accept={ACCEPT} className="sr-only" disabled={pending} onChange={(e) => void send(e.target.files?.[0], "UPLOAD")} />
        <label htmlFor="doc-camera" className="sr-only">{t("documents.photographAnInvoiceWithTheCamera")}</label>
        <input ref={cameraInput} id="doc-camera" type="file" accept="image/*" capture="environment" className="sr-only" disabled={pending} onChange={(e) => void send(e.target.files?.[0], "CAMERA")} />
      </div>
      {error && (
        <p className="alert-error mt-3" role="alert">
          {error.message}{" "}
          {error.existingId && (
            <Link href={`/app/documents/${error.existingId}`} className="font-[600] underline">
              {t("documents.openTheExistingDocument")}
            </Link>
          )}
        </p>
      )}
      <p className="hint mt-3">{t("documents.onlyStoreMembersCanSeeDocuments")}</p>
    </section>
  );
}
