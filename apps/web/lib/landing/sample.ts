import type { UiLanguage } from "@stockai/shared";

/**
 * Every figure in the landing page mockups. One made-up store, SYNTHETIC. Only the inputs are written down;
 * totals, days left and order quantities are calculated here, so that no two mockups can disagree.
 * A day is a number of days from today, so the example always plays today.
 */
export const TODAY = 0;
export const TOMORROW = 1;

type Item = { onHand: number; perDay: number; leadDays: number; reviewDays: number; safety: number; packSize: number };

/** The same rule as the forecast engine: demand until the next delivery plus safety stock, rounded up to full packs. */
export function plan(i: Item) {
  const reorderPoint = i.perDay * i.leadDays + i.safety;
  const target = i.perDay * (i.leadDays + i.reviewDays) + i.safety;
  const gap = Math.max(0, target - i.onHand);
  const packs = Math.ceil(gap / i.packSize);
  return { reorderPoint, target, gap, packs, units: packs * i.packSize, daysLeft: i.onHand / i.perDay };
}

const MOVES = [
  { day: -3, kind: "count", qty: 30 },
  { day: -2, kind: "received", qty: 24 },
  { day: -2, kind: "sold", qty: -12 },
  { day: -1, kind: "sold", qty: -12 },
  { day: TODAY, kind: "sold", qty: -12 },
] as const;
export const HISTORY = MOVES.map((m, i) => ({ ...m, balance: MOVES.slice(0, i + 1).reduce((sum, x) => sum + x.qty, 0) }));
export const RECEIPT = HISTORY.find((m) => m.kind === "received")!;

/** sold per day in the last two weeks, today last: its average is the "per day" of the example */
export const SOLD = [13, 15, 14, 10, 10, 11, 11, 12, 14, 13, 9, 12, 12, 12];

const COLA_INPUT: Item = { onHand: HISTORY.at(-1)!.balance, perDay: SOLD.reduce((sum, n) => sum + n, 0) / SOLD.length, leadDays: 2, reviewDays: 3, safety: 12, packSize: 12 };
export const COLA = { item: "landing.item.cola", ...COLA_INPUT, ...plan(COLA_INPUT) } as const;
/** what is left at the end of each day: counted until today, then expected */
export const COLA_WEEK = [
  ...[...new Map(HISTORY.map((m) => [m.day, m.balance]))].map(([day, stock]) => ({ day, stock, expected: false })),
  { day: TOMORROW, stock: Math.max(0, COLA.onHand - COLA.perDay), expected: true },
  { day: 2, stock: Math.max(0, COLA.onHand - 2 * COLA.perDay), expected: true },
];

export const FORECAST = [13, 15, 14, 10, 10, 11, 11].map((units, i) => ({ day: i + 1, units }));
export const FORECAST_TOTAL = FORECAST.reduce((sum, d) => sum + d.units, 0);

const MILK: Item = { onHand: 9, perDay: 5, leadDays: 2, reviewDays: 3, safety: 6, packSize: 12 };
const NOODLES: Item = { onHand: 22, perDay: 6, leadDays: 2, reviewDays: 3, safety: 12, packSize: 30 };
export const LOW_STOCK = [
  COLA,
  { item: "landing.item.milk", ...MILK, ...plan(MILK) },
  { item: "landing.item.noodles", ...NOODLES, ...plan(NOODLES) },
] as const;

/** amounts in cents of a USDC, the currency of the app (ADR-008) */
const PACK_PRICE = 360;
const SHIPPING = 120;
export const SUPPLIER_A = { name: "landing.supplierA", days: 1, packPrice: PACK_PRICE, shipping: SHIPPING, total: COLA.packs * PACK_PRICE + SHIPPING } as const;
export const SUPPLIER_B = { name: "landing.supplierB", days: 3, total: 1_820 } as const;

export const ORDERS = [
  { code: "PO-1042", item: COLA.item, status: "approval" },
  { code: "PO-1039", item: "landing.item.eggs", status: "arriving" },
  { code: "PO-1038", item: COLA.item, status: "received" },
] as const;
export const ORDER = ORDERS[0];
export const DELIVERED = ORDERS[2];
export const OPEN_ORDERS = ORDERS.filter((o) => o.status !== "received").length;
export const WAITING = ORDERS.filter((o) => o.status === "approval").length;

export const PRODUCTS = 248;
export const STOCK_VALUE = 730_000;
/** shares of the stock value, in percent */
export const CATEGORIES = [
  { name: "landing.cat.drinks", share: 38 },
  { name: "landing.cat.dairy", share: 21 },
  { name: "landing.cat.snacks", share: 18 },
  { name: "landing.cat.household", share: 13 },
  { name: "landing.cat.other", share: 10 },
] as const;

const LOCALE = { en: "en-US", vi: "vi-VN" } as const;

/** Dates and amounts of the mockups, in the language of the page. `today` is a date such as "2026-12-24". */
export function sampleFormats(language: UiLanguage, today: string) {
  const at = (day: number) => new Date(Date.parse(`${today}T00:00:00Z`) + day * 86_400_000);
  const intl = (options: Intl.DateTimeFormatOptions, locale: string = LOCALE[language]) => new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" });
  const number = (n: number, options?: Intl.NumberFormatOptions) => new Intl.NumberFormat(LOCALE[language], options).format(n);
  return {
    number,
    money: (cents: number) => `${number(cents / 100, { minimumFractionDigits: 2 })} USDC`,
    moneyRound: (cents: number) => `${number(Math.round(cents / 100))} USDC`,
    /** "Thu", "Th 5" */
    weekday: (day: number) => intl({ weekday: "short" }).format(at(day)),
    /** "Friday", "Thứ Sáu" */
    weekdayLong: (day: number) => intl({ weekday: "long" }).format(at(day)),
    /** "Thu, 24 Dec", "Th 5, 24 thg 12" */
    date: (day: number) => `${intl({ weekday: "short" }).format(at(day))}, ${intl({ day: "numeric", month: "short" }, language === "vi" ? "vi-VN" : "en-GB").format(at(day))}`,
  };
}
