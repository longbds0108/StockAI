"use client";

import { useEffect, useRef, useState } from "react";

type Props = {
  label: string;
  trigger: React.ReactNode;
  triggerClassName?: string;
  children: (close: () => void) => React.ReactNode;
  align?: "left" | "right";
  panelClassName?: string;
};

/** Click-to-open popover: closes on outside click, Escape, or when an item calls close(). */
export function Menu({ label, trigger, triggerClassName = "icon-btn", children, align = "right", panelClassName = "w-72" }: Props) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div ref={root} className="relative min-w-0">
      <button type="button" aria-label={label} aria-expanded={open} aria-haspopup="true" onClick={() => setOpen((v) => !v)} className={triggerClassName}>
        {trigger}
      </button>
      {open && (
        <div
          className={`pop-in absolute top-[calc(100%+6px)] z-50 rounded-xl border border-line-soft bg-white p-1.5 shadow-[var(--shadow-pop)] ${
            align === "right" ? "right-0" : "left-0"
          } ${panelClassName}`}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

export const menuItemClass =
  "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13.5px] text-ink transition-colors hover:bg-canvas min-h-10";
