"use client";

import { useEffect, useState } from "react";
import { Sparkles } from "lucide-react";

// Sample insights, same synthetic store as the dashboard preview.
const INSIGHTS = [
  "Coca-Cola runs out in 1.5 days · order 60",
  "Supplier A arrives before the stockout",
  "Noodles are overstocked · skip this week",
  "6 fast movers need a count today",
];

export function InsightTicker() {
  const [i, setI] = useState(0);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = window.setInterval(() => setI((v) => (v + 1) % INSIGHTS.length), 3200);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="mx-auto inline-flex max-w-full items-center gap-2.5 rounded-full border border-line-soft bg-white/80 py-1.5 pr-4 pl-1.5 shadow-[0_1px_2px_rgb(16_24_40/0.04),0_8px_24px_-12px_rgb(244_81_44/0.35)] backdrop-blur-sm">
      <span className="relative inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-white">
        <Sparkles size={13} strokeWidth={2.2} />
        <span className="absolute inset-0 rounded-full pulse-dot" aria-hidden />
      </span>
      <span className="sr-only">Sample AI insight: {INSIGHTS[i]}</span>
      <span className="relative h-5 min-w-0 flex-1 overflow-hidden text-left" aria-hidden>
        <span
          className="flex flex-col transition-transform duration-500 ease-[cubic-bezier(0.2,0.7,0.2,1)]"
          style={{ transform: `translateY(-${i * 20}px)` }}
        >
          {INSIGHTS.map((t) => (
            <span key={t} className="block h-5 truncate text-[13px] leading-5 font-[500] text-ink/80">
              {t}
            </span>
          ))}
        </span>
      </span>
    </div>
  );
}
