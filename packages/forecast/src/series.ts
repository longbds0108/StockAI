import { dayRange, type YMD } from "./dates";

/**
 * Sales history for one product, one row per recorded day.
 *
 * Rules (no double counting, no invented zeros):
 * - A day with no row is MISSING: it is "not recorded", never a zero-sales day.
 * - A row with qty 0 is RECORDED with zero sales ("sold none"), which is real information.
 * - When several rows exist for the same day, the winner is the highest source rank, then the newest snapshot version.
 *   The others are counted as duplicates (and as conflicts if their qty differs).
 * - STOCKOUT days were recorded but the shelf was empty, so demand is censored: kept for display, never used for fitting.
 * - Stock received (RECEIPT movements) is never a sales number. Ledger SALE movements are not a demand source either:
 *   they duplicate the manual daily sales they came from (checked separately, see quality.ts).
 */
export type SourceName = "MANUAL" | "POS" | "CSV" | "INFERRED";

export type SalesRow = {
  date: YMD;
  qty: number;
  source: SourceName;
  stockoutFlag: boolean;
  version: number;
  provenance: string;
};

export type DayStatus = "RECORDED" | "MISSING" | "STOCKOUT";
export type Day = { date: YMD; status: DayStatus; qty: number | null; source: SourceName | null };

export const SOURCE_RANK: Record<SourceName, number> = { MANUAL: 4, POS: 3, CSV: 2, INFERRED: 1 };

export type SeriesQuality = {
  firstRecordedDate: YMD | null;
  lastRecordedDate: YMD | null;
  /** days from the first record to the end of the window (inclusive) */
  windowDays: number;
  recordedDays: number;
  zeroDays: number;
  stockoutDays: number;
  missingDays: number;
  /** recorded or stockout days / window days */
  coverage: number;
  stockoutShare: number;
  bySource: Record<SourceName, number>;
  duplicates: number;
  conflicts: number;
};

export function pickWinners(rows: SalesRow[]) {
  const byDate = new Map<YMD, SalesRow[]>();
  for (const r of rows) byDate.set(r.date, [...(byDate.get(r.date) ?? []), r]);
  const winners = new Map<YMD, SalesRow>();
  let duplicates = 0;
  let conflicts = 0;
  for (const [date, list] of byDate) {
    const sorted = [...list].sort((a, b) => SOURCE_RANK[b.source] - SOURCE_RANK[a.source] || b.version - a.version);
    const win = sorted[0]!;
    winners.set(date, win);
    duplicates += sorted.length - 1;
    conflicts += sorted.slice(1).filter((r) => r.qty !== win.qty).length;
  }
  return { winners, duplicates, conflicts };
}

export function buildSeries(rows: SalesRow[], from: YMD, to: YMD): { days: Day[]; quality: SeriesQuality } {
  const { winners, duplicates, conflicts } = pickWinners(rows.filter((r) => r.date >= from && r.date <= to));
  const days: Day[] = dayRange(from, to).map((date) => {
    const w = winners.get(date);
    if (!w) return { date, status: "MISSING", qty: null, source: null };
    return { date, status: w.stockoutFlag ? "STOCKOUT" : "RECORDED", qty: w.qty, source: w.source };
  });
  const firstRecorded = days.find((d) => d.status !== "MISSING")?.date ?? null;
  const lastRecorded = [...days].reverse().find((d) => d.status !== "MISSING")?.date ?? null;
  const windowStart = firstRecorded ?? to;
  const inWindow = days.filter((d) => d.date >= windowStart);
  const recorded = inWindow.filter((d) => d.status === "RECORDED");
  const stockout = inWindow.filter((d) => d.status === "STOCKOUT");
  const missing = inWindow.filter((d) => d.status === "MISSING");
  const windowDays = inWindow.length;
  const bySource: Record<SourceName, number> = { MANUAL: 0, POS: 0, CSV: 0, INFERRED: 0 };
  for (const d of inWindow) if (d.source) bySource[d.source] += 1;
  const quality: SeriesQuality = {
    firstRecordedDate: firstRecorded,
    lastRecordedDate: lastRecorded,
    windowDays,
    recordedDays: recorded.length,
    zeroDays: recorded.filter((d) => d.qty === 0).length,
    stockoutDays: stockout.length,
    missingDays: missing.length,
    coverage: windowDays === 0 ? 0 : (recorded.length + stockout.length) / windowDays,
    stockoutShare: recorded.length + stockout.length === 0 ? 0 : stockout.length / (recorded.length + stockout.length),
    bySource,
    duplicates,
    conflicts,
  };
  return { days, quality };
}

/** Observations usable for fitting: recorded, not censored by a stockout. */
export function observations(days: Day[]): { date: YMD; y: number }[] {
  return days.filter((d) => d.status === "RECORDED").map((d) => ({ date: d.date, y: d.qty! }));
}
