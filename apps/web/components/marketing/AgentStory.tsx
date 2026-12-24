"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { AlertTriangle, Check, CheckCircle2, Clock, MessageCircle, Sparkles } from "lucide-react";

/* Synthetic example used across the page:
   Coca-Cola 330ml, stock 18, demand 12/day, lead 2d, review 3d, safety 12, pack 12. */

const STEPS = [
  {
    kicker: "Detect",
    title: "Spot the risk before the shelf is empty",
    text: "StockAI projects stock from your counts and sales. Coca-Cola 330ml runs out in about a day and a half.",
    visual: <RiskVisual />,
  },
  {
    kicker: "Calculate",
    title: "Know exactly how much to buy",
    text: "Clear rules, rounded to real pack sizes. Every number is shown, nothing is hidden.",
    visual: <MathVisual />,
  },
  {
    kicker: "Compare",
    title: "Pick the supplier that arrives in time",
    text: "Landed cost, delivery time and track record, side by side. Unknown history is marked, never guessed.",
    visual: <CompareVisual />,
  },
  {
    kicker: "Approve",
    title: "You approve. Then it is sent.",
    text: "Nothing is bought until you approve the exact order. Your supplier gets a ready-to-send Zalo message.",
    visual: <ApproveVisual />,
  },
];

export function AgentStory() {
  const [active, setActive] = useState(0);
  const refs = useRef<(HTMLDivElement | null)[]>([]);

  useEffect(() => {
    const els = refs.current.filter(Boolean) as HTMLDivElement[];
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) setActive(Number((e.target as HTMLElement).dataset.step));
        }
      },
      { rootMargin: "-45% 0px -45% 0px" },
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);

  return (
    <div className="mt-14 grid gap-10 lg:mt-20 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:gap-20">
      {/* Steps */}
      <div className="relative">
        <div className="absolute top-0 bottom-0 left-[15px] hidden w-px bg-line lg:block" aria-hidden>
          <div
            className="w-px bg-primary transition-[height] duration-500 ease-out"
            style={{ height: `${((active + 1) / STEPS.length) * 100}%` }}
          />
        </div>
        {STEPS.map((s, i) => (
          <div
            key={s.kicker}
            ref={(el) => {
              refs.current[i] = el;
            }}
            data-step={i}
            className={`relative pb-14 last:pb-0 lg:flex lg:min-h-[62vh] lg:flex-col lg:justify-center lg:pb-0 lg:pl-14 lg:transition-opacity lg:duration-500 ${
              active === i ? "lg:opacity-100" : "lg:opacity-35"
            }`}
          >
            <span
              className={`absolute top-1/2 left-0 hidden h-[31px] w-[31px] -translate-y-1/2 items-center justify-center rounded-full text-[12px] font-[650] transition-colors duration-500 lg:inline-flex ${
                i <= active ? "bg-primary text-white" : "bg-white text-subtle ring-1 ring-line"
              }`}
            >
              {i + 1}
            </span>
            <div className="text-[13px] font-[600] tracking-[0.02em] text-primary">
              <span className="lg:hidden">0{i + 1} · </span>
              {s.kicker}
            </div>
            <h3 className="heading mt-2 text-[1.625rem] sm:text-[2rem]">{s.title}</h3>
            <p className="mt-3 max-w-md text-[16px] leading-[1.6] text-muted">{s.text}</p>
            <div className="mt-7 lg:hidden">
              <Panel>{s.visual}</Panel>
            </div>
          </div>
        ))}
      </div>

      {/* Sticky stage (desktop) */}
      <div className="hidden lg:block">
        <div className="sticky top-[calc(50vh-262px)]">
          <div className="relative">
            <StageGlow />
            <Panel className="relative">
              <div className="flex h-14 items-center justify-between border-b border-line-soft px-5">
                <span className="inline-flex items-center gap-2 text-[13px] font-[600] text-ink">
                  <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-primary text-white">
                    <Sparkles size={13} />
                  </span>
                  StockAI Agent
                </span>
                <span className="flex items-center gap-1.5" aria-hidden>
                  {STEPS.map((s, i) => (
                    <span
                      key={s.kicker}
                      className={`h-1.5 rounded-full transition-all duration-500 ${
                        i === active ? "w-6 bg-primary" : i < active ? "w-1.5 bg-primary-soft" : "w-1.5 bg-line"
                      }`}
                    />
                  ))}
                </span>
                <span className="text-[12px] text-muted tabular-nums">
                  Step {active + 1} of {STEPS.length}
                </span>
              </div>
              <div className="relative h-[480px]">
              {STEPS.map((s, i) => (
                <div
                  key={s.kicker}
                  className={`absolute inset-0 flex items-center justify-center p-8 transition-[opacity,transform] duration-500 ease-[cubic-bezier(0.2,0.7,0.2,1)] ${
                    active === i
                      ? "translate-y-0 opacity-100"
                      : i < active
                        ? "pointer-events-none -translate-y-3 opacity-0"
                        : "pointer-events-none translate-y-3 opacity-0"
                  }`}
                  aria-hidden={active !== i}
                >
                  <div className={`story-scale w-full max-w-[440px] ${active === i ? "story-on" : ""}`}>{s.visual}</div>
                </div>
              ))}
              </div>
            </Panel>
          </div>
        </div>
      </div>
    </div>
  );
}

function Panel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={`overflow-hidden rounded-[24px] border border-line-soft bg-white shadow-[0_1px_2px_rgb(16_24_40/0.04),0_30px_60px_-30px_rgb(16_24_40/0.18),0_50px_100px_-50px_rgb(244_81_44/0.35)] ${className}`}
    >
      <div className="p-4 sm:p-5 lg:contents">{children}</div>
    </div>
  );
}

function StageGlow() {
  const bands = [
    { x: "-6%", w: 70, top: "8%", h: "70%", o: 0.55, blur: 18 },
    { x: "4%", w: 26, top: "20%", h: "64%", o: 0.75, blur: 10 },
    { x: "88%", w: 90, top: "18%", h: "70%", o: 0.5, blur: 22 },
    { x: "100%", w: 30, top: "4%", h: "66%", o: 0.7, blur: 10 },
  ];
  return (
    <div className="pointer-events-none absolute inset-[-40px]" aria-hidden>
      {bands.map((b, i) => (
        <span
          key={i}
          className="streak"
          style={
            {
              "--x": b.x,
              "--w": b.w,
              "--scale": 1,
              "--top": b.top,
              "--h": b.h,
              "--o": b.o,
              "--blur": `${b.blur}px`,
              "--dur": `${11 + i}s`,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

/* ---------------- Step visuals ---------------- */

function RiskVisual() {
  // stock level over 10 past days, then projection
  const past = [66, 60, 55, 48, 44, 39, 34, 29, 24, 18];
  const W = 400;
  const H = 210;
  const pl = 26;
  const pr = 10;
  const pt = 14;
  const pb = 24;
  const n = 13;
  const x = (i: number) => pl + (i * (W - pl - pr)) / (n - 1);
  const y = (v: number) => pt + (1 - v / 72) * (H - pt - pb);
  const path = past.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(" ");
  const proj = `M${x(9)} ${y(18)} L${x(10)} ${y(6)} L${x(10.5)} ${y(0)}`;
  return (
    <div>
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-[12px] text-muted">Coca-Cola 330ml · stock on hand</div>
          <div className="mt-1 text-[30px] font-[650] tracking-[-0.03em]">
            18 <span className="text-[14px] font-[500] text-muted">units</span>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-lg bg-blush px-2.5 py-1.5 text-[12px] font-[600] text-primary-deep">
          <AlertTriangle size={14} />
          Runs out in ~1.5 days
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="mt-3 h-auto w-full" role="img" aria-label="Stock falling below the reorder point">
        <defs>
          <linearGradient id="risk-area" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="#f4512c" stopOpacity="0.18" />
            <stop offset="1" stopColor="#f4512c" stopOpacity="0" />
          </linearGradient>
        </defs>
        <rect x={pl} y={y(36)} width={W - pl - pr} height={y(0) - y(36)} fill="#fff1ec" />
        <line x1={pl} x2={W - pr} y1={y(36)} y2={y(36)} stroke="#ff9c83" strokeDasharray="4 4" />
        <text x={W - pr} y={y(36) - 6} textAnchor="end" fontSize="10" fill="#c23a19">
          Reorder point 36
        </text>
        {[0, 24, 48, 72].map((v) => (
          <text key={v} x={pl - 8} y={y(v) + 3} textAnchor="end" fontSize="9" fill="#98a2b3">
            {v}
          </text>
        ))}
        <path d={`${path} L${x(9)} ${y(0)} L${x(0)} ${y(0)} Z`} fill="url(#risk-area)" />
        <path d={path} fill="none" stroke="#f4512c" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="story-draw" />
        <path d={proj} fill="none" stroke="#c23a19" strokeWidth="2.5" strokeDasharray="5 5" strokeLinecap="round" />
        <circle cx={x(9)} cy={y(18)} r="5" fill="#fff" stroke="#f4512c" strokeWidth="2.5" />
        <circle cx={x(10.5)} cy={y(0)} r="4" fill="#c23a19" className="story-blink" />
        <text x={x(9)} y={H - 6} textAnchor="middle" fontSize="9" fill="#667085">
          Today
        </text>
        <text x={x(10.5)} y={H - 6} textAnchor="middle" fontSize="9" fill="#c23a19">
          Empty
        </text>
      </svg>
    </div>
  );
}

function MathVisual() {
  const rows: [string, string][] = [
    ["Demand", "12 / day (estimated)"],
    ["Lead time + review", "2 + 3 days"],
    ["Safety stock", "12 units"],
    ["Target stock", "12 × 5 + 12 = 72"],
    ["Gap to target", "72 − 18 = 54"],
  ];
  return (
    <div>
      <div className="flex items-center gap-2 text-[12px] font-[600] text-ink">
        <Sparkles size={14} className="text-primary" />
        How we got this number
      </div>
      <dl className="mt-4 space-y-0 divide-y divide-line-soft rounded-2xl border border-line-soft">
        {rows.map(([k, v], i) => (
          <div
            key={k}
            className="story-row flex items-center justify-between gap-3 px-4 py-3 text-[13px]"
            style={{ "--row": i } as CSSProperties}
          >
            <dt className="text-muted">{k}</dt>
            <dd className="font-[550] text-ink tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
      <div
        className="story-row mt-4 flex items-end justify-between rounded-2xl bg-primary px-5 py-4 text-white shadow-[0_16px_30px_-16px_rgb(244_81_44/0.9)]"
        style={{ "--row": rows.length } as CSSProperties}
      >
        <div>
          <div className="text-[12px] text-white/80">Round up to packs of 12</div>
          <div className="text-[13px] font-[550]">5 packs</div>
        </div>
        <div className="text-[44px] leading-none font-[680] tracking-[-0.04em]">
          60<span className="ml-1 text-[15px] font-[550] tracking-normal text-white/85">units</span>
        </div>
      </div>
    </div>
  );
}

function Bar({ v, label, muted }: { v: number; label: string; muted?: boolean }) {
  return (
    <div className="grid grid-cols-[64px_1fr] items-center gap-2 text-[11px]">
      <span className="text-muted">{label}</span>
      <span className="h-1.5 overflow-hidden rounded-full bg-surface">
        <span
          className={`story-bar block h-full rounded-full ${muted ? "bg-glow" : "bg-primary"}`}
          style={{ "--w": `${v}%` } as CSSProperties}
        />
      </span>
    </div>
  );
}

function CompareVisual() {
  return (
    <div className="space-y-3">
      <div className="story-row rounded-2xl p-4 ring-2 ring-primary" style={{ "--row": 0 } as CSSProperties}>
        <div className="flex items-center justify-between">
          <span className="text-[14px] font-[620]">Supplier A</span>
          <span className="inline-flex items-center gap-1 rounded-md bg-primary px-2 py-0.5 text-[11px] font-[600] text-white">
            <Check size={12} strokeWidth={3} />
            Best choice
          </span>
        </div>
        <div className="mt-1 flex items-center gap-3 text-[12px] text-muted">
          <span className="inline-flex items-center gap-1">
            <Clock size={12} />
            Arrives in 1 day
          </span>
          <span className="font-[600] text-ink">₫480,000</span>
        </div>
        <div className="mt-3 space-y-1.5">
          <Bar v={86} label="Cost" />
          <Bar v={95} label="Speed" />
          <Bar v={90} label="Track record" />
        </div>
      </div>
      <div className="story-row rounded-2xl p-4 ring-1 ring-line-soft" style={{ "--row": 1 } as CSSProperties}>
        <div className="flex items-center justify-between">
          <span className="text-[14px] font-[620] text-ink/80">Supplier B</span>
          <span className="rounded-md bg-[#fff8e6] px-2 py-0.5 text-[11px] font-[600] text-[#93590b]">After stockout</span>
        </div>
        <div className="mt-1 flex items-center gap-3 text-[12px] text-muted">
          <span className="inline-flex items-center gap-1">
            <Clock size={12} />
            Arrives in 3 days
          </span>
          <span className="font-[600] text-ink/80">₫455,000</span>
        </div>
        <div className="mt-3 space-y-1.5">
          <Bar v={100} label="Cost" muted />
          <Bar v={45} label="Speed" muted />
          <div className="grid grid-cols-[64px_1fr] items-center gap-2 text-[11px]">
            <span className="text-muted">Track record</span>
            <span className="text-subtle">Not enough history</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function ApproveVisual() {
  return (
    <div className="space-y-3">
      <div className="rounded-2xl border border-line-soft p-4">
        <div className="flex items-center justify-between">
          <span className="text-[13px] font-[620]">PO-1042 · Supplier A</span>
          <span className="story-swap relative inline-flex h-6 items-center">
            <span className="swap-a rounded-md bg-blush px-2 py-0.5 text-[11px] font-[600] text-primary-deep">
              Needs approval
            </span>
            <span className="swap-b absolute right-0 inline-flex items-center gap-1 rounded-md bg-[#ecfdf3] px-2 py-0.5 text-[11px] font-[600] whitespace-nowrap text-[#12805c]">
              <Check size={11} strokeWidth={3} />
              Approved
            </span>
          </span>
        </div>
        <dl className="mt-3 space-y-1.5 text-[13px]">
          <div className="flex justify-between">
            <dt className="text-muted">Coca-Cola 330ml</dt>
            <dd>5 packs × ₫90,000</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted">Shipping</dt>
            <dd>₫30,000</dd>
          </div>
          <div className="flex justify-between border-t border-line-soft pt-1.5 font-[620]">
            <dt>Total</dt>
            <dd>₫480,000</dd>
          </div>
        </dl>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <span className="inline-flex h-10 items-center justify-center rounded-lg text-[13px] font-[550] text-ink ring-1 ring-line">
            Reject
          </span>
          <span className="story-press inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-primary text-[13px] font-[600] text-white">
            <Check size={14} strokeWidth={2.6} />
            Approve
          </span>
        </div>
      </div>
      <div className="story-toast flex items-start gap-3 rounded-2xl bg-ink p-4 text-white shadow-[0_20px_40px_-20px_rgb(16_24_40/0.6)]">
        <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/10">
          <MessageCircle size={16} />
        </span>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[13px] font-[600]">
            Message ready for Supplier A
            <CheckCircle2 size={14} className="text-primary-soft" />
          </div>
          <p className="mt-1 text-[12px] leading-[1.5] text-white/70">
            “Please deliver tomorrow: Coca-Cola 330ml × 5 packs. PO-1042.”
          </p>
        </div>
      </div>
    </div>
  );
}
