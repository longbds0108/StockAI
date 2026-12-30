"use client";

import { useI18n } from "@/lib/i18n/client";
import { Portal } from "./Portal";
import { useEffect, useRef } from "react";
import { X } from "lucide-react";

type Props = {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  width?: string;
};

/** Right-side drawer on desktop, bottom sheet on mobile. Escape and backdrop close it. */
export function Drawer({ open, onClose, title, description, children, footer, width = "max-w-[560px]" }: Props) {
  const { t } = useI18n();
  const panel = useRef<HTMLDivElement>(null);
  useModalBehaviour(open, onClose, panel);
  if (!open) return null;
  return (
    <Portal>
    <div className="fixed inset-0 z-50 flex items-end sm:items-stretch sm:justify-end">
      <div className="fade-in absolute inset-0 bg-ink/30" onClick={onClose} aria-hidden />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={`sheet-up drawer-sm-right relative flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-3xl bg-white shadow-[var(--shadow-pop)] outline-none sm:max-h-none sm:rounded-none sm:rounded-l-3xl ${width}`}
      >
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-line-soft px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <h2 className="text-[17px] font-[640] tracking-[-0.02em]">{title}</h2>
            {description && <p className="mt-0.5 text-[13px] text-muted">{description}</p>}
          </div>
          <button onClick={onClose} data-drawer-close aria-label={t("common.close")} className="icon-btn -mr-2 -mt-1">
            <X size={18} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-5 sm:px-6">{children}</div>
        {footer && <div className="border-t border-line-soft px-5 py-3.5 sm:px-6">{footer}</div>}
      </div>
    </div>
    </Portal>
  );
}

/**
 * Escape to close, body scroll lock, focus moves into the panel and back on close.
 * The field to start in carries `data-autofocus`: React's own `autoFocus` runs before this effect,
 * and the button to go back to would be forgotten.
 */
export function useModalBehaviour(open: boolean, onClose: () => void, panel: React.RefObject<HTMLElement | null>) {
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    const first = panel.current?.querySelector<HTMLElement>("[data-autofocus]") ?? panel.current?.querySelector<HTMLElement>("input,select,textarea,button:not([data-drawer-close])");
    (first ?? panel.current)?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close.current();
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      before?.focus?.();
    };
  }, [open, panel]);
}
