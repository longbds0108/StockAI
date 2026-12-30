"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { useI18n } from "@/lib/i18n/client";
import { LogoMark } from "@/components/marketing/Logo";
import { useModalBehaviour } from "@/components/ui/Drawer";
import { Portal } from "@/components/ui/Portal";
import type { UploadState } from "./UploadStage";

type Props = {
  /** null: no file yet, the drop area is shown */
  state: UploadState | null;
  /** the same file can be sent again */
  canRetry: boolean;
  onClose: () => void;
  onCancel: () => void;
  onRetry: () => void;
  onAnother: () => void;
  onDone: () => void;
  children: ReactNode;
};

export function UploadDialog({ state, canRetry, onClose, onCancel, onRetry, onAnother, onDone, children }: Props) {
  const { t } = useI18n();
  const panel = useRef<HTMLDivElement>(null);
  const done = useRef<HTMLButtonElement>(null);
  const sending = state === "sending";
  // a stray Escape or a click beside the dialog must not stop an upload: Cancel and the cross do that
  const dismiss = () => {
    if (!sending) onClose();
  };
  useModalBehaviour(true, dismiss, panel);
  useEffect(() => {
    if (state === "saved") done.current?.focus();
  }, [state]);

  return (
    <Portal>
      <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
        <div className="fade-in absolute inset-0 bg-ink/30" onClick={dismiss} aria-hidden />
        <div
          ref={panel}
          role="dialog"
          aria-modal="true"
          aria-label={t("documents.uploadAPurchaseInvoice")}
          tabIndex={-1}
          className="sheet-up dialog-in relative flex max-h-[96dvh] w-full max-w-[540px] flex-col rounded-t-3xl bg-white shadow-[var(--shadow-pop)] outline-none sm:rounded-3xl"
        >
          <div className="flex items-center gap-3 border-b border-line-soft px-5 py-3.5">
            <LogoMark />
            <h2 className="min-w-0 flex-1 truncate text-[16px] font-[640] tracking-[-0.02em]">{t("documents.uploadAPurchaseInvoice")}</h2>
            <button type="button" onClick={onClose} data-drawer-close aria-label={t("common.close")} className="icon-btn -mr-2">
              <X size={18} />
            </button>
          </div>
          <div className="min-h-[352px] flex-1 overflow-y-auto px-5 pt-5">{children}</div>
          <div className="flex flex-wrap justify-end gap-2 px-5 pb-5 pt-4">
            {state === "saved" ? (
              <button type="button" onClick={onAnother} className="btn btn-ghost">
                {t("documents.upload.another")}
              </button>
            ) : (
              <button type="button" onClick={sending ? onCancel : onClose} className="btn btn-ghost">
                {t("common.cancel")}
              </button>
            )}
            {state === "failed" ? (
              <button type="button" onClick={canRetry ? onRetry : onAnother} className="btn btn-primary">
                {canRetry ? t("documents.upload.retry") : t("documents.upload.chooseOther")}
              </button>
            ) : (
              <button ref={done} type="button" onClick={onDone} disabled={state !== "saved"} className="btn btn-primary">
                {t("documents.upload.done")}
              </button>
            )}
          </div>
        </div>
      </div>
    </Portal>
  );
}
