import type { I18n } from "@/lib/i18n/core";

/** Totals in several currencies, one after the other. They are never added together. */
export const moneyList = (fmt: I18n["fmt"], totals: { currency: string; minor: string }[]) => totals.map((x) => fmt.money(x.minor, x.currency)).join(" · ");

/** The main total for a tile, and the other currencies as a note. The store's own currency comes first. */
export function mainAndRest(fmt: I18n["fmt"], totals: { currency: string; minor: string }[]): { value: string; rest: string } {
  return { value: totals[0] ? fmt.money(totals[0].minor, totals[0].currency) : "—", rest: moneyList(fmt, totals.slice(1)) };
}

export const percent = (fmt: I18n["fmt"], bps: number | null) => (bps === null ? "—" : fmt.number(bps / 10_000, { style: "percent", maximumFractionDigits: 1 }));
