"use client";

import { useEffect, useRef, useState } from "react";
import { currencyInfo } from "@stockai/shared";
import { useI18n } from "@/lib/i18n/client";

export type TrendDay = { date: string; revenueMinor: string | null };
const H = 220;
const PAD = { l: 58, r: 8, t: 14, b: 26 };

/** 1, 2 or 5 times a power of ten, at least `v`. */
function niceStep(v: number) {
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 5, 10].map((m) => m * p).find((s) => s >= v)!;
}

/**
 * Revenue per day in ONE currency. A day without a recorded amount has no bar: it is unknown, not zero.
 * Bar heights use floating point; every number shown as text comes from the exact amount.
 */
export function RevenueTrend({ days, currency }: { days: TrendDay[]; currency: string }) {
  const { t, fmt } = useI18n();
  const [at, setAt] = useState<number | null>(null);
  // drawn at its real width, so the labels keep their size on a phone
  const box = useRef<HTMLElement>(null);
  const [W, setW] = useState(720);
  useEffect(() => {
    const seen = new ResizeObserver(([e]) => { if (e && e.contentRect.width > 0) setW(Math.max(240, Math.round(e.contentRect.width))); });
    if (box.current) seen.observe(box.current);
    return () => seen.disconnect();
  }, []);
  const scale = 10 ** currencyInfo(currency).minorDigits;
  const values = days.map((d) => (d.revenueMinor === null ? null : Number(d.revenueMinor) / scale));
  const known = values.filter((v): v is number => v !== null);
  const max = Math.max(0, ...known);
  const min = Math.min(0, ...known);
  const step = niceStep((max - min || 1) / 3);
  const top = Math.ceil(max / step) * step || step;
  const bottom = Math.floor(min / step) * step;
  const ticks = Array.from({ length: Math.round((top - bottom) / step) + 1 }, (_, i) => bottom + i * step);
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const band = iw / days.length;
  const bw = Math.min(24, Math.max(1.5, band - 2));
  const y = (v: number) => PAD.t + ih - ((v - bottom) / (top - bottom)) * ih;
  const x = (i: number) => PAD.l + band * (i + 0.5);
  const day = at === null ? null : days[at]!;
  const text = (d: TrendDay) => (d.revenueMinor === null ? t("finance.noAmountThatDay") : fmt.money(d.revenueMinor, currency));
  const compact = { notation: "compact", maximumFractionDigits: 1 } as const;
  // rounded at the end of the bar, square at the zero line
  const bar = (i: number, v: number) => {
    const h = Math.abs(y(v) - y(0));
    const r = Math.min(4, bw / 2, h);
    const [l, rr, y0, s] = [x(i) - bw / 2, x(i) + bw / 2, y(0), v < 0 ? -1 : 1];
    return `M${l},${y0} V${y0 - s * (h - r)} Q${l},${y0 - s * h} ${l + r},${y0 - s * h} H${rr - r} Q${rr},${y0 - s * h} ${rr},${y0 - s * (h - r)} V${y0} Z`;
  };

  return (
    <figure ref={box} className="relative w-full" onPointerLeave={() => setAt(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={t("finance.revenuePerDayIn", { currency })}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} stroke={v === 0 ? "var(--color-line)" : "var(--color-line-soft)"} />
            <text x={PAD.l - 8} y={y(v) + 4} textAnchor="end" className="fill-current text-[11px] tabular-nums text-muted">{fmt.number(v, top >= 10_000 ? compact : { maximumFractionDigits: 6 })}</text>
          </g>
        ))}
        {values.map((v, i) => (v === null || v === 0 ? null : <path key={days[i]!.date} d={bar(i, v)} className="grow" style={{ "--zero": `${y(0)}px`, "--wait": `${120 + (i / days.length) * 320}ms` } as React.CSSProperties} fill="var(--color-primary)" opacity={at === null || at === i ? 1 : 0.45} />))}
        {days.map((d, i) => (
          <rect key={d.date} x={PAD.l + band * i} y={PAD.t} width={band} height={ih} fill="transparent" onPointerEnter={() => setAt(i)} onPointerDown={() => setAt(i)} />
        ))}
        <text x={PAD.l} y={H - 8} className="fill-current text-[11px] text-muted">{fmt.day(days[0]!.date)}</text>
        {days.length > 1 && <text x={W - PAD.r} y={H - 8} textAnchor="end" className="fill-current text-[11px] text-muted">{fmt.day(days[days.length - 1]!.date)}</text>}
      </svg>
      {day && at !== null && (
        <div className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 whitespace-nowrap rounded-lg bg-white px-3 py-2 text-center shadow-[var(--shadow-pop)] ring-1 ring-line-soft" style={{ left: `${Math.min(86, Math.max(14, (x(at) / W) * 100))}%` }}>
          <p className="text-[13px] font-[650] text-ink">{text(day)}</p>
          <p className="text-[11.5px] text-muted">{fmt.day(day.date)}</p>
        </div>
      )}
      <details className="mt-2">
        <summary className="cursor-pointer text-[12.5px] text-muted hover:text-ink">{t("finance.showAsTable")}</summary>
        <div className="mt-2 max-h-64 overflow-y-auto rounded-lg ring-1 ring-line-soft">
          <table className="data-table">
            <thead><tr><th>{t("sales.date")}</th><th className="is-num">{t("finance.revenue")}</th></tr></thead>
            <tbody>
              {days.map((d) => <tr key={d.date}><td>{fmt.day(d.date)}</td><td className={`is-num ${d.revenueMinor === null ? "text-subtle" : ""}`}>{text(d)}</td></tr>)}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
