import { getI18n } from "@/lib/i18n/server";

/** Plain SVG charts (no new dependency). Every chart has a text summary next to it for screen readers. */

function addDaysLabel(ymd: string, n: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

type Hist = { date: string; status: "RECORDED" | "MISSING" | "STOCKOUT" | "INFERRED"; qty: number | null };

const W = 720;
const H = 240;
const PAD = { l: 40, r: 12, t: 14, b: 28 };

export async function DemandChart({
  history,
  forecast,
  low,
  high,
  startDate,
  unit,
}: {
  history: Hist[];
  forecast: number[] | null;
  low: number[] | null;
  high: number[] | null;
  startDate: string;
  unit: string;
}) {
  const { t, fmt } = await getI18n();
  const hist = history.slice(-60);
  const n = hist.length + (forecast?.length ?? 0);
  if (n === 0) return null;
  const maxVal = Math.max(1, ...hist.map((h) => h.qty ?? 0), ...(forecast ?? []), ...(high ?? []));
  const yMax = Math.ceil(maxVal * 1.15);
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const x = (i: number) => PAD.l + (i + 0.5) * (iw / n);
  const y = (v: number) => PAD.t + ih - (v / yMax) * ih;
  const bw = Math.max(2, (iw / n) * 0.62);
  const ticks = [0, Math.round(yMax / 2), yMax];
  const fc = forecast ?? [];
  const lastHist = hist.length;

  const band =
    low && high && fc.length
      ? [
          ...fc.map((_, i) => `${x(lastHist + i)},${y(high[i] ?? 0)}`),
          ...fc.map((_, i) => `${x(lastHist + fc.length - 1 - i)},${y(low[fc.length - 1 - i] ?? 0)}`),
        ].join(" ")
      : null;
  const line = fc.map((v, i) => `${i === 0 ? "M" : "L"}${x(lastHist + i)},${y(v)}`).join(" ");
  const first = hist[0]?.date;
  // the right-hand label is the last forecast day when there is one, else the last history day
  const last = fc.length ? addDaysLabel(startDate, fc.length - 1) : hist[hist.length - 1]?.date;

  return (
    <figure className="w-full">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={t("forecast.chartOfDailySalesAndThe", { count: fc.length, unit })}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} stroke="var(--color-line-soft, #e5e7eb)" strokeWidth="1" />
            <text x={PAD.l - 6} y={y(t) + 4} textAnchor="end" className="fill-current text-[10px] text-subtle">{t}</text>
          </g>
        ))}
        {hist.map((h, i) =>
          h.status === "MISSING" ? null : (
            <rect
              key={h.date}
              x={x(i) - bw / 2}
              y={y(h.qty ?? 0)}
              width={bw}
              height={Math.max(0, PAD.t + ih - y(h.qty ?? 0))}
              rx="1.5"
              className={h.status === "STOCKOUT" ? "fill-current text-subtle opacity-40" : "fill-current text-primary"}
            >
              <title>{`${fmt.day(h.date)}: ${h.status === "STOCKOUT" ? t("forecast.outOfStockRecorded", { value: h.qty ?? 0 }) : `${h.qty ?? 0} ${unit}`}`}</title>
            </rect>
          ),
        )}
        {band && <polygon points={band} className="fill-current text-primary opacity-10" />}
        {line && <path d={line} fill="none" strokeWidth="2" strokeDasharray="5 4" className="stroke-current text-primary" />}
        {first && <text x={PAD.l} y={H - 8} className="fill-current text-[10px] text-subtle">{fmt.day(first)}</text>}
        {last && <text x={W - PAD.r} y={H - 8} textAnchor="end" className="fill-current text-[10px] text-subtle">{fmt.day(last)}</text>}
      </svg>
      <figcaption className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted">
        <span>{t("forecast.solidBarsRecordedSales")}</span>
        <span>{t("forecast.lightBarsOutOfStockDays")}</span>
        <span>{t("forecast.dashedLineForecast")}</span>
        {band && <span>{t("forecast.lightAreaEstimateRange")}</span>}
        <span>{t("forecast.blankDaysHaveNoSalesData")}</span>
      </figcaption>
    </figure>
  );
}

/** Projected stock if sales continue at the forecast rate and no order arrives (open orders are not known until M3). */
export async function StockPathChart({ onHand, dailyMean, reorderPoint, unit }: { onHand: number; dailyMean: number; reorderPoint: number | null; unit: string }) {
  const { t, fmt } = await getI18n();
  const days = 30;
  const pts = Array.from({ length: days + 1 }, (_, t) => Math.max(0, onHand - dailyMean * t));
  const yMax = Math.max(1, Math.ceil(Math.max(onHand, reorderPoint ?? 0) * 1.1));
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const x = (t: number) => PAD.l + (t / days) * iw;
  const y = (v: number) => PAD.t + ih - (v / yMax) * ih;
  const path = pts.map((v, t) => `${t === 0 ? "M" : "L"}${x(t)},${y(v)}`).join(" ");
  return (
    <figure className="w-full">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={t("forecast.projectedStockOverDaysIfNothing", { days })}>
        <line x1={PAD.l} x2={W - PAD.r} y1={y(0)} y2={y(0)} stroke="var(--color-line, #d1d5db)" />
        {reorderPoint !== null && reorderPoint > 0 && (
          <>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(reorderPoint)} y2={y(reorderPoint)} strokeDasharray="4 4" className="stroke-current text-warning" />
            <text x={W - PAD.r} y={y(reorderPoint) - 4} textAnchor="end" className="fill-current text-[10px] text-warning">{t("forecast.reorderPoint3", { reorderPoint })}</text>
          </>
        )}
        <path d={path} fill="none" strokeWidth="2.5" className="stroke-current text-primary" />
        <text x={PAD.l} y={y(pts[0]!) - 6} className="fill-current text-[10px] text-muted">{fmt.num(onHand, 0)} {unit}</text>
        <text x={W - PAD.r} y={H - 8} textAnchor="end" className="fill-current text-[10px] text-subtle">{t("forecast.days3", { days })}</text>
      </svg>
      <figcaption className="mt-2 text-[12px] text-muted">{t("forecast.projectedStockIfSalesFollowThe")}</figcaption>
    </figure>
  );
}

/** Days of supply per product, longest first, capped at 60 days for readability. */
export async function DaysBars({ rows }: { rows: { name: string; days: number; risk: string }[] }) {
  const { t, fmt } = await getI18n();
  const cap = 60;
  const rowH = 26;
  const h = rows.length * rowH + 8;
  const labelW = 190;
  const iw = W - labelW - 60;
  return (
    <svg viewBox={`0 0 ${W} ${h}`} className="h-auto w-full" role="img" aria-label={t("forecast.daysOfStockLeftByProduct")}>
      {rows.map((r, i) => {
        const v = Math.min(cap, Math.max(0, r.days));
        const barW = (v / cap) * iw;
        const danger = r.risk === "HIGH" || r.risk === "STOCKOUT";
        return (
          <g key={`${r.name}-${i}`} transform={`translate(0, ${i * rowH + 4})`}>
            <text x={0} y={16} className="fill-current text-[12px] text-ink">{r.name.length > 26 ? `${r.name.slice(0, 25)}…` : r.name}</text>
            <rect x={labelW} y={5} width={iw} height={12} rx="6" className="fill-current text-canvas" />
            <rect x={labelW} y={5} width={barW} height={12} rx="6" className={danger ? "fill-current text-danger" : "fill-current text-primary"}>
              <title>{t("forecast.aboutDaysLeft", { name: r.name, days: fmt.num(r.days, 1) })}</title>
            </rect>
            <text x={W} y={16} textAnchor="end" className="fill-current text-[11px] text-muted">{t("forecast.days4", { days: fmt.num(r.days, 1) })}</text>
          </g>
        );
      })}
    </svg>
  );
}
