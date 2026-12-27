"use client";

import { useState } from "react";
import { Camera, FileUp } from "lucide-react";
import { useI18n } from "@/lib/i18n/client";

type Props = { onFile: (file: File | undefined) => void; onChoose: () => void; onCamera: () => void; className?: string };

/** Drop a file here, or choose or photograph one. On the page, and again in the dialog. */
export function DropZone({ onFile, onChoose, onCamera, className = "" }: Props) {
  const { t } = useI18n();
  const [dragging, setDragging] = useState(false);
  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        onFile(e.dataTransfer.files?.[0]);
      }}
      className={`flex flex-col items-center justify-center gap-3 rounded-xl border-[1.5px] border-dashed px-4 py-7 text-center transition-colors ${dragging ? "border-primary bg-primary-light/50" : "border-line"} ${className}`}
    >
      <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-primary-light text-primary">
        <FileUp size={20} aria-hidden />
      </span>
      <div>
        <p className="text-[14px] font-[600] text-ink">{t("documents.uploadAPurchaseInvoice")}</p>
        <p className="mt-0.5 text-[12.5px] text-muted">{t("documents.jpgPngWebpImageOrPdf")}</p>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <button type="button" className="btn btn-primary btn-sm" onClick={onCamera}>
          <Camera size={16} />{" "}{t("documents.photographInvoice")}
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onChoose}>
          <FileUp size={16} />{" "}{t("documents.chooseImageOrPdf")}
        </button>
      </div>
    </div>
  );
}
