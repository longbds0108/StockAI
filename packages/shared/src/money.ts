/**
 * Money and quantity units. Never use floats for money.
 * - VND: whole dong as bigint.
 * - USDC (ERC-20 view): 6-decimal micro units as bigint.
 * - Arc native USDC: 18 decimals; 1 USDC6 unit = 10^12 native units.
 */

export class MoneyFormatError extends Error {
  constructor(public readonly code: "INVALID_AMOUNT") {
    super(code);
  }
}

const USDC_RE = /^\d+(\.\d{1,6})?$/;
const VND_RE = /^\d+$/;

/** Parse a user-entered VND amount (whole dong, no separators). Zero allowed. */
export function parseVnd(input: string): bigint {
  const s = input.trim();
  if (!VND_RE.test(s)) throw new MoneyFormatError("INVALID_AMOUNT");
  return BigInt(s);
}

/** Parse a positive USDC amount with at most 6 decimals into micro units. */
export function parseUsdc6(input: string): bigint {
  const s = input.trim();
  if (!USDC_RE.test(s)) throw new MoneyFormatError("INVALID_AMOUNT");
  const [whole = "0", frac = ""] = s.split(".");
  const value = BigInt(whole) * 1_000_000n + BigInt(frac.padEnd(6, "0") || "0");
  if (value <= 0n) throw new MoneyFormatError("INVALID_AMOUNT");
  return value;
}

export const USDC6_TO_NATIVE18 = 10n ** 12n;
export const toNative18 = (usdc6: bigint): bigint => usdc6 * USDC6_TO_NATIVE18;
/** Floors native 18-decimal units to the 6-decimal ERC-20 view. */
export const toUsdc6Floor = (native18: bigint): bigint => native18 / USDC6_TO_NATIVE18;

export function formatUsdc6(value: bigint): string {
  const neg = value < 0n;
  const abs = neg ? -value : value;
  const whole = abs / 1_000_000n;
  const frac = (abs % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}

/** "1234567" -> "1.234.567 ₫" (Vietnamese grouping). */
export function formatVnd(value: bigint): string {
  const neg = value < 0n;
  const digits = (neg ? -value : value).toString();
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${neg ? "-" : ""}${grouped} ₫`;
}
