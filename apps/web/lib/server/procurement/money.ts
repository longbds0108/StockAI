import { AppError, type CurrencyCode, CURRENCY_CODES, isCurrencyCode, LEGACY_CURRENCY } from "@stockai/shared";

/**
 * Amounts in API requests (ADR-005). `<name>Minor` is minor units of the record's currency. `<name>Vnd` is the key
 * used before ADR-005: whole dong, accepted only when the record is in VND.
 */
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

/** Reads `<name>Minor`, or `<name>Vnd` for VND. Undefined when neither is present. */
export function readAmount(input: object, name: string, currency: string, path = ""): bigint | undefined {
  const a = input as Amounts;
  const minor = a[`${name}Minor`];
  const vnd = a[`${name}Vnd`];
  if (given(minor) && given(vnd)) throw invalid(`${path}${name}Minor`, "Send the amount once");
  if (given(minor)) return minorFromInput(minor, `${path}${name}Minor`);
  if (!given(vnd)) return undefined;
  if (currency !== LEGACY_CURRENCY) throw invalid(`${path}${name}Vnd`, `This record is in ${currency}, not VND`);
  return minorFromInput(vnd, `${path}${name}Vnd`);
}

export function requireAmount(input: object, name: string, currency: string, path = ""): bigint {
  const v = readAmount(input, name, currency, path);
  if (v === undefined) throw invalid(`${path}${name}Minor`, `${path}${name}Minor is required`, "Required");
  return v;
}

/** The currency of a request: named, or VND when it uses the old `…Vnd` keys, or the given default. */
export function currencyFromInput(value: unknown, usesVndKeys: boolean, fallback: string): CurrencyCode {
  if (given(value)) {
    if (!isCurrencyCode(value)) throw new AppError("VALIDATION_FAILED", "Unsupported currency", [{ path: "currency", message: `One of ${CURRENCY_CODES.join(", ")}` }]);
    return value;
  }
  if (usesVndKeys) return LEGACY_CURRENCY;
  if (!isCurrencyCode(fallback)) throw new AppError("VALIDATION_FAILED", "Unsupported currency", [{ path: "currency", message: "Unsupported" }]);
  return fallback;
}

export const hasVndKey = (input: object, ...names: string[]) => names.some((n) => given((input as Amounts | null)?.[`${n}Vnd`]));

/**
 * An amount in an API response: `<name>Minor`, plus the old `<name>Vnd`, which is null when the amount is not VND
 * so that an old client can never read cents or micro-USDC as dong.
 */
export function amountOut<N extends string, V extends bigint | null>(name: N, minor: V, currency: string) {
  const text = minor === null ? null : minor.toString();
  return { [`${name}Minor`]: text, [`${name}Vnd`]: currency === LEGACY_CURRENCY ? text : null } as { [K in `${N}Minor`]: V extends null ? string | null : string } & { [K in `${N}Vnd`]: string | null };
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
