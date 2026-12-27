"use client";

import { createContext, useCallback, useContext, useState } from "react";
import { CheckCircle2, AlertCircle } from "lucide-react";

type Toast = { id: number; message: string; tone: "success" | "error" };
const Ctx = createContext<(message: string, tone?: Toast["tone"]) => void>(() => {});

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((message: string, tone: Toast["tone"] = "success") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-2), { id, message, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3200);
  }, []);
  return (
    <Ctx.Provider value={push}>
      {children}
      {/* on a phone at the top: at the bottom it covered the button for the next step */}
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 top-[calc(12px+env(safe-area-inset-top))] z-[70] flex flex-col items-center gap-2 px-4 lg:bottom-20 lg:top-auto lg:items-end lg:px-6"
      >
        {toasts.map((t) => (
          <div key={t.id} className="sheet-up pointer-events-auto flex items-center gap-2.5 rounded-xl bg-ink px-4 py-3 text-[13.5px] font-[520] text-white shadow-[var(--shadow-pop)]">
            {t.tone === "success" ? <CheckCircle2 size={17} className="text-[#4ade80]" /> : <AlertCircle size={17} className="text-[#fca5a5]" />}
            {t.message}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export const useToast = () => useContext(Ctx);
