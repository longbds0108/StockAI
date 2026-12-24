import { AppError } from "@stockai/shared";

/** VND amounts: whole dong as bigint. Accepts a non-negative integer as number or digit string. */
const MAX_VND = 10n ** 12n;

export function vndFromInput(value: unknown, field: string): bigint {
  let s: string;
  if (typeof value === "number" && Number.isSafeInteger(value)) s = String(value);
  else if (typeof value === "string") s = value.trim();
  else throw new AppError("VALIDATION_FAILED", `${field} must be a whole number of dong`, [{ path: field, message: "Invalid amount" }]);
  if (!/^\d{1,13}$/.test(s)) throw new AppError("VALIDATION_FAILED", `${field} must be a whole number of dong`, [{ path: field, message: "Invalid amount" }]);
  const v = BigInt(s);
  if (v > MAX_VND) throw new AppError("VALIDATION_FAILED", `${field} is too large`, [{ path: field, message: "Too large" }]);
  return v;
}

/** Quantity in base units: integer ≥ 0 (or ≥1 when `positive`). */
export function qtyFromInput(input: unknown, field: string, positive = true): number {
  // forms send quantities as text ("12"); accept whole-number text only, never "1.5" or "1e3"
  const value = typeof input === "string" && /^\d{1,9}$/.test(input.trim()) ? Number(input.trim()) : input;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < (positive ? 1 : 0) || value > 1_000_000) {
    throw new AppError("VALIDATION_FAILED", `${field} must be a whole number`, [{ path: field, message: "Invalid quantity" }]);
  }
  return value;
}
