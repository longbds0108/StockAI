/**
 * Currency registry and money in minor units (ADR-005). An amount is always a bigint in the minor unit of its own
 * currency plus the currency code: 10000 VND = 10000n "VND", 1.25 USDC = 1250000n "USDC". Never a float, and two
 * amounts in different currencies are never added. To support another currency, add one entry here.
 */
export type CurrencyKind = "FIAT" | "STABLECOIN";
export type CurrencyInfo = {
  code: string;
  /** digits after the decimal point in the minor unit */
  minorDigits: number;
  kind: CurrencyKind;
  symbol: string;
  /** stablecoins only: the fiat currency the coin is designed to track */
  peg?: string;
};

export const CURRENCIES = {
  USDC: { code: "USDC", minorDigits: 6, kind: "STABLECOIN", symbol: "USDC", peg: "USD" },
  USD: { code: "USD", minorDigits: 2, kind: "FIAT", symbol: "$" },
  VND: { code: "VND", minorDigits: 0, kind: "FIAT", symbol: "₫" },
  EUR: { code: "EUR", minorDigits: 2, kind: "FIAT", symbol: "€" },
  SGD: { code: "SGD", minorDigits: 2, kind: "FIAT", symbol: "S$" },
  THB: { code: "THB", minorDigits: 2, kind: "FIAT", symbol: "฿" },
  JPY: { code: "JPY", minorDigits: 0, kind: "FIAT", symbol: "¥" },
} as const satisfies Record<string, CurrencyInfo>;

export type CurrencyCode = keyof typeof CURRENCIES;
export const CURRENCY_CODES = Object.keys(CURRENCIES) as [CurrencyCode, ...CurrencyCode[]];

/** Platform default for new stores. Existing stores keep the currency they already have. */
export const DEFAULT_CURRENCY: CurrencyCode = "USDC";
/** The only settlement currency, on Arc Testnet only (6 decimals through the ERC-20 interface). */
export const SETTLEMENT_CURRENCY: CurrencyCode = "USDC";
/** Currency of every amount written before ADR-005. */
export const LEGACY_CURRENCY: CurrencyCode = "VND";

export const isCurrencyCode = (v: unknown): v is CurrencyCode => typeof v === "string" && Object.hasOwn(CURRENCIES, v);

export function currencyInfo(code: string): CurrencyInfo {
  if (!isCurrencyCode(code)) throw new CurrencyError("UNSUPPORTED_CURRENCY", code);
  return CURRENCIES[code];
}

export class CurrencyError extends Error {
  constructor(
    public readonly code: "UNSUPPORTED_CURRENCY" | "INVALID_AMOUNT" | "INVALID_RATE" | "CURRENCY_MISMATCH",
    detail = "",
  ) {
    super(detail ? `${code}: ${detail}` : code);
  }
}

/** Canonical decimal text ("1234.5", no grouping) → minor units. More decimals than the currency has is an error. */
export function toMinor(decimal: string, currency: string): bigint {
  const { minorDigits } = currencyInfo(currency);
  const m = /^(\d{1,18})(?:\.(\d+))?$/.exec(decimal.trim());
  if (!m || (m[2]?.length ?? 0) > minorDigits) throw new CurrencyError("INVALID_AMOUNT");
  return BigInt(m[1]! + (m[2] ?? "").padEnd(minorDigits, "0"));
}

/** Minor units → canonical decimal text, all digits of the currency ("12.50"), or trimmed ("12.5"). */
export function fromMinor(minor: bigint, currency: string, trim = false): string {
  const { minorDigits } = currencyInfo(currency);
  const neg = minor < 0n;
  const s = (neg ? -minor : minor).toString().padStart(minorDigits + 1, "0");
  const whole = minorDigits ? s.slice(0, -minorDigits) : s;
  let frac = minorDigits ? s.slice(-minorDigits) : "";
  if (trim) frac = frac.replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}

/** Decimal and group separators of a locale. */
function separators(locale: string) {
  const parts = new Intl.NumberFormat(locale).formatToParts(1234567.8);
  return { group: parts.find((p) => p.type === "group")?.value ?? ",", decimal: parts.find((p) => p.type === "decimal")?.value ?? "." };
}

/**
 * Text a person typed, in their locale, → minor units. "10.000" is ten thousand in vi-VN and ten in en-US, so the
 * locale decides. Grouping must be regular (groups of three); anything ambiguous is refused, never guessed.
 */
export function parseMoneyInput(text: string, currency: string, locale: string): bigint {
  const sep = separators(locale);
  let s = text.trim().replace(/[\s\u00a0\u202f]/g, "");
  const { symbol, code } = currencyInfo(currency);
  for (const mark of [code, symbol, currency === "VND" ? "đ" : ""]) {
    if (mark && s.toUpperCase().endsWith(mark.toUpperCase())) s = s.slice(0, -mark.length);
    else if (mark && s.toUpperCase().startsWith(mark.toUpperCase())) s = s.slice(mark.length);
  }
  const cut = s.lastIndexOf(sep.decimal);
  let whole = cut === -1 ? s : s.slice(0, cut);
  const frac = cut === -1 ? null : s.slice(cut + sep.decimal.length);
  if (!/^\s$/.test(sep.group) && whole.includes(sep.group)) {
    const groups = whole.split(sep.group);
    if (!/^\d{1,3}$/.test(groups[0]!) || groups.slice(1).some((g) => !/^\d{3}$/.test(g))) throw new CurrencyError("INVALID_AMOUNT");
    whole = groups.join("");
  }
  if (!/^\d+$/.test(whole) || (frac !== null && !/^\d+$/.test(frac))) throw new CurrencyError("INVALID_AMOUNT");
  return toMinor(frac === null ? whole : `${whole}.${frac}`, currency);
}

/** Minor units → text for an input box, in the person's locale, without grouping ("12,5" in vi-VN). */
export const moneyInputText = (minor: bigint | string, currency: string, locale: string): string =>
  fromMinor(BigInt(minor), currency, true).replace(".", separators(locale).decimal);

/**
 * Display text in the reader's locale, always naming the currency. Digits come from the bigint, not from a float.
 * `maxDigits` shortens long fractions (a converted USDC amount); an original amount is never shortened.
 */
export function formatMoney(minor: bigint | string | number | null | undefined, currency: string, locale: string, opts: { maxDigits?: number } = {}): string {
  if (minor === null || minor === undefined || minor === "") return "—";
  const info = currencyInfo(currency);
  let value = BigInt(minor);
  let digits = info.minorDigits;
  if (opts.maxDigits !== undefined && opts.maxDigits < digits) {
    value = divRound(value, 10n ** BigInt(digits - opts.maxDigits));
    digits = opts.maxDigits;
  }
  const neg = value < 0n;
  const s = (neg ? -value : value).toString().padStart(digits + 1, "0");
  const whole = digits ? s.slice(0, -digits) : s;
  let frac = digits ? s.slice(-digits) : "";
  // USDC has 6 decimals: show at least 2, and only the further digits that are used
  if (info.kind === "STABLECOIN") frac = frac.replace(/0+$/, "").padEnd(Math.min(2, digits), "0");
  const number = `${neg ? "-" : ""}${new Intl.NumberFormat(locale).format(BigInt(whole))}${frac ? separators(locale).decimal + frac : ""}`;
  if (info.kind === "STABLECOIN") return `${number} ${info.code}`;
  const pattern = new Intl.NumberFormat(locale, { style: "currency", currency: info.code, minimumFractionDigits: 0, maximumFractionDigits: 0 }).formatToParts(1);
  const at = pattern.findIndex((p) => p.type === "integer");
  const text = (parts: typeof pattern) => parts.map((p) => p.value).join("");
  return `${text(pattern.slice(0, at))}${number}${text(pattern.slice(at + 1))}`;
}

/* ---------------- rates ---------------- */

const RATE_SCALE_DIGITS = 18;
const RATE_SCALE = 10n ** BigInt(RATE_SCALE_DIGITS);

/** Rounds half away from zero. */
export function divRound(n: bigint, d: bigint): bigint {
  if (d <= 0n) throw new CurrencyError("INVALID_RATE");
  const neg = n < 0n;
  const q = ((neg ? -n : n) * 2n + d) / (2n * d);
  return neg ? -q : q;
}

/** A decimal rate ("25987.812739") as an integer scaled by 10^18. */
export function rateToScaled(rate: string): bigint {
  const m = /^(\d{1,15})(?:\.(\d{1,18}))?$/.exec(rate.trim());
  if (!m) throw new CurrencyError("INVALID_RATE", rate);
  const v = BigInt(m[1]! + (m[2] ?? "").padEnd(RATE_SCALE_DIGITS, "0"));
  if (v <= 0n) throw new CurrencyError("INVALID_RATE", rate);
  return v;
}

export function scaledToRate(v: bigint): string {
  const s = v.toString().padStart(RATE_SCALE_DIGITS + 1, "0");
  const frac = s.slice(-RATE_SCALE_DIGITS).replace(/0+$/, "");
  return `${s.slice(0, -RATE_SCALE_DIGITS)}${frac ? `.${frac}` : ""}`;
}

/** Units of `to` per one unit of `from`, from two rates against the same base. */
export const crossRate = (basePerFrom: string, basePerTo: string): string =>
  scaledToRate(divRound(rateToScaled(basePerTo) * RATE_SCALE, rateToScaled(basePerFrom)));

/** amount(from) × rate → amount(to), in minor units, rounded half away from zero. */
export function convertMinor(minor: bigint, from: string, to: string, rate: string): bigint {
  const f = 10n ** BigInt(currencyInfo(from).minorDigits);
  const t = 10n ** BigInt(currencyInfo(to).minorDigits);
  return divRound(minor * rateToScaled(rate) * t, f * RATE_SCALE);
}
