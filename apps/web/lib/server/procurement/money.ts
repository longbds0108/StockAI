import { AppError, DEFAULT_CURRENCY } from "@stockai/shared";

/** Amounts in API requests: `<name>Minor`, whole minor units of the record's currency (USDC: 6 decimals). */
const MAX_MINOR = 10n ** 12n;

const invalid = (field: string, message: string, detail = "Invalid amount") => new AppError("VALIDATION_FAILED", message, [{ path: field, message: detail }]);

export function minorFromInput(value: unknown, field: string): bigint {
  let s: string;
  if (typeof value === "number" && Number.isSafeInteger(value)) s = String(value);
  else if (typeof value === "string") s = value.trim();
  else throw invalid(field, `${field} must be a whole number of minor units`);
  if (!/^\d{1,13}$/.test(s)) throw invalid(field, `${field} must be a whole number of minor units`);
  const v = BigInt(s);
  if (v > MAX_MINOR) throw invalid(field, `${field} is too large`, "Too large");
  return v;
}

type Amounts = Record<string, unknown>;
const given = (v: unknown) => v !== undefined && v !== null;

/** Reads `<name>Minor`. Undefined when it is not present. */
export function readAmount(input: object, name: string, path = ""): bigint | undefined {
  const minor = (input as Amounts)[`${name}Minor`];
  return given(minor) ? minorFromInput(minor, `${path}${name}Minor`) : undefined;
}

export function requireAmount(input: object, name: string, path = ""): bigint {
  const v = readAmount(input, name, path);
  if (v === undefined) throw invalid(`${path}${name}Minor`, `${path}${name}Minor is required`, "Required");
  return v;
}

/** New amounts are in USDC (ADR-008). A request that names another currency is refused, never converted or relabelled. */
export function usdcOnly(value?: unknown): typeof DEFAULT_CURRENCY {
  if (given(value) && value !== DEFAULT_CURRENCY) throw new AppError("USDC_ONLY", "New amounts are in USDC only", [{ path: "currency", message: "USDC only" }]);
  return DEFAULT_CURRENCY;
}

/** An amount in an API response: `<name>Minor`, next to the record's `currency`. */
export function amountOut<N extends string, V extends bigint | null>(name: N, minor: V) {
  return { [`${name}Minor`]: minor === null ? null : minor.toString() } as { [K in `${N}Minor`]: V extends null ? string | null : string };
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
