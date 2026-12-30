"use client";

import { useI18n } from "@/lib/i18n/client";
import { useEffect, useRef, useState } from "react";
import Link from "@/components/ui/Link";
import { useRouter } from "@/lib/client/router";
import { apiUpload } from "@/lib/client/api";
import { FILE_REJECT_LABEL } from "@/lib/i18n/labels";
import { DropZone } from "./upload/DropZone";
import { UploadDialog } from "./upload/UploadDialog";
import { UploadStage, type UploadState } from "./upload/UploadStage";
import styles from "./upload/upload.module.css";

const ACCEPT = "image/jpeg,image/png,image/webp,application/pdf,.pdf,.jpg,.jpeg,.png,.webp";
const MAX_BYTES = 10 * 1024 * 1024;

type Source = "UPLOAD" | "CAMERA";
/** codes, not words: the words follow the language when it is changed */
type UploadError = { code: string; reason?: string; existingId?: string; /** the file itself was refused: sending it again changes nothing */ final?: boolean };
type Job = { id: string; file: File; source: Source; state: UploadState; documentId?: string; /** the picture has told the end as well */ settled?: boolean };

/**
 * Upload an invoice: drag & drop or file picker on desktop, camera on phones (capture="environment").
 * The server checks the real file type; the browser's type and the name are only hints.
 */
export function UploadDocument({ storeId }: { storeId: string }) {
  const { t, fmt } = useI18n();
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState<UploadError | null>(null);
  const [cancelled, setCancelled] = useState(false);
  const running = useRef<AbortController | null>(null);
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined);
  const sent = useRef(0);
  const pending = job?.state === "sending";

  async function send(file: File | undefined, source: Source) {
    if (fileInput.current) fileInput.current.value = "";
    if (cameraInput.current) cameraInput.current.value = "";
    if (!file || running.current) return;
    setError(null);
    setCancelled(false);
    if (file.size > MAX_BYTES) return setError({ code: "FILE_TOO_LARGE", reason: "TOO_LARGE" });

    const control = new AbortController();
    running.current = control;
    sent.current = 0;
    const next: Job = { id: crypto.randomUUID(), file, source, state: "sending" };
    setJob(next);
    setOpen(true);
    const r = await apiUpload<{ id: string }>(storeId, file, {
      purpose: "INVOICE",
      key: crypto.randomUUID(),
      fields: { source },
      signal: control.signal,
      onProgress: (part) => {
        if (running.current === control) sent.current = part;
      },
    });
    if (running.current !== control) return; // cancelled meanwhile
    running.current = null;
    if (r.ok) return setJob({ ...next, state: "saved", documentId: r.data.id });
    const details = Array.isArray(r.error.details) ? undefined : r.error.details;
    const reason = details?.reason;
    const duplicate = r.error.code === "DOCUMENT_DUPLICATE";
    setError({
      code: r.error.code,
      reason,
      existingId: duplicate ? details?.documentId : undefined,
      final: duplicate || Boolean(reason),
    });
    setJob({ ...next, state: "failed" });
  }

  /** back to the drop area; a running upload stops */
  function clear() {
    const stopped = running.current;
    running.current = null;
    stopped?.abort();
    // the file may have arrived just before: the notice says so, and the list below is read again
    setCancelled(Boolean(stopped || (job?.documentId && !job.settled)));
    if (stopped || job?.documentId) router.refresh();
    setJob(null);
    setError(null);
  }
  function close() {
    clear();
    setOpen(false);
  }

  // a file chosen before hydration fires no React onChange. On a timer: React may mount twice in development,
  // and the first, discarded mount must not start an upload that its own cleanup then stops
  useEffect(() => {
    clearTimeout(leaving.current);
    const timer = setTimeout(() => {
      const f = fileInput.current?.files?.[0];
      if (f) void send(f, "UPLOAD");
    });
    return () => {
      clearTimeout(timer);
      // leaving the page stops the upload. A moment later: in development React also takes effects away and puts them
      // back while the page stays, and that must not stop anything
      leaving.current = setTimeout(() => running.current?.abort());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once on mount
  }, []);

  const zone = { onFile: (f: File | undefined) => void send(f, "UPLOAD"), onChoose: () => fileInput.current?.click(), onCamera: () => cameraInput.current?.click() };
  const message = error && (
    <p className="alert-error mt-3" role="alert">
      <span>
        {error.reason && FILE_REJECT_LABEL[error.reason] ? t(FILE_REJECT_LABEL[error.reason]!) : fmt.error(error.code)}{" "}
        {error.existingId && (
          <Link href={`/app/documents/${error.existingId}`} className="font-[600] underline">
            {t("documents.openTheExistingDocument")}
          </Link>
        )}
      </span>
    </p>
  );

  const notice = cancelled && <p className="alert-info mt-3" role="status">{t("documents.upload.cancelled")}</p>;

  return (
    <section className="app-card p-5" aria-label={t("documents.uploadDocument")}>
      <DropZone {...zone} />
      <label htmlFor="doc-file" className="sr-only">{t("documents.chooseADocumentFile")}</label>
      <input ref={fileInput} id="doc-file" type="file" accept={ACCEPT} className="sr-only" disabled={pending} onChange={(e) => void send(e.target.files?.[0], "UPLOAD")} />
      <label htmlFor="doc-camera" className="sr-only">{t("documents.photographAnInvoiceWithTheCamera")}</label>
      <input ref={cameraInput} id="doc-camera" type="file" accept="image/*" capture="environment" className="sr-only" disabled={pending} onChange={(e) => void send(e.target.files?.[0], "CAMERA")} />
      {!open && message}
      {!open && notice}
      <p className="hint mt-3">{t("documents.onlyStoreMembersCanSeeDocuments")}</p>

      {open && (
        <UploadDialog
          state={job?.state === "saved" && !job.settled ? "sending" : (job?.state ?? null)}
          canRetry={!error?.final}
          onClose={close}
          onCancel={clear}
          onRetry={() => job && void send(job.file, job.source)}
          onAnother={clear}
          onDone={() => job?.documentId && router.pushFresh(`/app/documents/${job.documentId}`)}
        >
          {job ? (
            <UploadStage key={job.id} file={job.file} state={job.state} sent={sent} onSettled={() => setJob((j) => (j?.id === job.id ? { ...j, settled: true } : j))} leaving={<DropZone {...zone} className={styles.zone} />} />
          ) : (
            <DropZone {...zone} className={styles.zone} />
          )}
          {message}
          {!job && notice}
        </UploadDialog>
      )}
    </section>
  );
}
