"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Camera, FileUp, Loader2 } from "lucide-react";
import { errorText, FILE_REJECT_LABEL } from "@/lib/i18n/vi";

const ACCEPT = "image/jpeg,image/png,image/webp,application/pdf,.pdf,.jpg,.jpeg,.png,.webp";
const MAX_BYTES = 10 * 1024 * 1024;

type UploadError = { message: string; existingId?: string };

/**
 * Upload an invoice: drag & drop or file picker on desktop, camera on phones (capture="environment").
 * The server checks the real file type; the browser's type and the name are only hints.
 */
export function UploadDocument({ storeId }: { storeId: string }) {
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<UploadError | null>(null);

  async function send(file: File | undefined, source: "UPLOAD" | "CAMERA") {
    if (!file || pending) return;
    setError(null);
    if (file.size > MAX_BYTES) return setError({ message: FILE_REJECT_LABEL.TOO_LARGE! });
    setPending(true);
    const form = new FormData();
    form.set("file", file);
    form.set("source", source);
    try {
      const res = await fetch(`/api/v1/stores/${storeId}/documents`, { method: "POST", body: form, credentials: "same-origin" });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.data?.id) {
        router.push(`/app/documents/${json.data.id}`);
        return;
      }
      const err = json?.error ?? { code: "INTERNAL" };
      const reason = err.details?.reason as string | undefined;
      setError({
        message: reason && FILE_REJECT_LABEL[reason] ? FILE_REJECT_LABEL[reason]! : errorText(err.code),
        existingId: err.code === "DOCUMENT_DUPLICATE" ? (err.details?.documentId as string | undefined) : undefined,
      });
    } catch {
      setError({ message: errorText("NETWORK") });
    } finally {
      setPending(false);
      if (fileInput.current) fileInput.current.value = "";
      if (cameraInput.current) cameraInput.current.value = "";
    }
  }

  // a file chosen before hydration fires no React onChange
  useEffect(() => {
    const f = fileInput.current?.files?.[0];
    if (f) void send(f, "UPLOAD");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once on mount
  }, []);

  return (
    <section className="app-card p-5" aria-label="Tải chứng từ">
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
          <p className="text-[14px] font-[600] text-ink">{pending ? "Đang tải lên…" : "Tải hóa đơn nhập hàng"}</p>
          <p className="mt-0.5 text-[12.5px] text-muted">Ảnh JPG/PNG/WEBP hoặc PDF, tối đa 10 MB và 10 trang. Kéo thả vào đây hoặc chọn file.</p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => cameraInput.current?.click()}>
            <Camera size={16} /> Chụp hóa đơn
          </button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => fileInput.current?.click()}>
            <FileUp size={16} /> Chọn ảnh hoặc PDF
          </button>
        </div>
        <label htmlFor="doc-file" className="sr-only">Chọn file chứng từ</label>
        <input ref={fileInput} id="doc-file" type="file" accept={ACCEPT} className="sr-only" disabled={pending} onChange={(e) => void send(e.target.files?.[0], "UPLOAD")} />
        <label htmlFor="doc-camera" className="sr-only">Chụp hóa đơn bằng camera</label>
        <input ref={cameraInput} id="doc-camera" type="file" accept="image/*" capture="environment" className="sr-only" disabled={pending} onChange={(e) => void send(e.target.files?.[0], "CAMERA")} />
      </div>
      {error && (
        <p className="alert-error mt-3" role="alert">
          {error.message}{" "}
          {error.existingId && (
            <Link href={`/app/documents/${error.existingId}`} className="font-[600] underline">
              Mở chứng từ đã có
            </Link>
          )}
        </p>
      )}
      <p className="hint mt-3">Chứng từ chỉ thành viên cửa hàng xem được. StockAI đọc thành bản nháp; tồn kho chỉ thay đổi khi bạn xác nhận.</p>
    </section>
  );
}
