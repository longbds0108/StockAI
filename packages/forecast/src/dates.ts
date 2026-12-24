/** Calendar dates as "YYYY-MM-DD". Arithmetic is done in UTC so no DST or timezone shift can creep in. */
export type YMD = string;

export const isYMD = (s: string): s is YMD => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

export function addDays(d: YMD, n: number): YMD {
  const t = Date.parse(`${d}T00:00:00Z`) + n * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

/** b − a in whole days. */
export function diffDays(a: YMD, b: YMD): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** Inclusive list of dates; empty when to < from. */
export function dayRange(from: YMD, to: YMD): YMD[] {
  const n = diffDays(from, to);
  if (n < 0) return [];
  return Array.from({ length: n + 1 }, (_, i) => addDays(from, i));
}

/** 0 = Sunday … 6 = Saturday. */
export const weekday = (d: YMD): number => new Date(`${d}T00:00:00Z`).getUTCDay();

/** "Today" in a store's timezone as YYYY-MM-DD. */
export function localToday(timezone: string, now: Date = new Date()): YMD {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(now);
}
