"use client";

import { useI18n } from "@/lib/i18n/client";
import { Portal } from "./Portal";
import { useRef } from "react";
import { AlertTriangle } from "lucide-react";
import { useModalBehaviour } from "./Drawer";

type Props = {
  open: boolean;
  title: string;
  children?: React.ReactNode;
  confirmLabel: string;
  tone?: "danger" | "primary";
  pending?: boolean;
  /** something is still missing in the dialog */
  disabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

export function ConfirmDialog({ open, title, children, confirmLabel, tone = "primary", pending, disabled, onConfirm, onCancel }: Props) {
  const { t } = useI18n();
  const panel = useRef<HTMLDivElement>(null);
  useModalBehaviour(open, onCancel, panel);
  if (!open) return null;
  return (
    <Portal>
    <div className="fixed inset-0 z-[60] flex items-end justify-center p-0 sm:items-center sm:p-4">
      <div className="fade-in absolute inset-0 bg-ink/30" onClick={onCancel} aria-hidden />
      <div
        ref={panel}
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="sheet-up dialog-in relative w-full max-w-[420px] rounded-t-3xl bg-white p-5 shadow-[var(--shadow-pop)] outline-none sm:rounded-3xl sm:p-6"
      >
        <div className="flex gap-3.5">
          <span
            className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${
              tone === "danger" ? "bg-danger-bg text-danger" : "bg-primary-light text-primary"
            }`}
          >
            <AlertTriangle size={18} />
          </span>
          <div className="min-w-0">
            <h2 className="text-[16px] font-[640]">{title}</h2>
            {children && <div className="mt-1.5 text-[13.5px] leading-relaxed text-muted">{children}</div>}
          </div>
        </div>
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={onCancel} className="btn btn-ghost">
            {t("common.cancel")}
          </button>
          <button type="button" onClick={onConfirm} disabled={pending || disabled} className={`btn ${tone === "danger" ? "btn-danger" : "btn-primary"}`}>
            {pending ? t("common.working") : confirmLabel}
          </button>
        </div>
      </div>
    </div>
    </Portal>
  );
}
