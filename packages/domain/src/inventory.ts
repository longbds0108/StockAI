/**
 * Stock ledger rules (spec §3.1). Pure functions; the database enforces the same rules with CHECKs.
 */

export const MOVEMENT_TYPES = [
  "OPENING",
  "RECEIPT",
  "SALE",
  "SHRINKAGE",
  "CUSTOMER_RETURN",
  "SUPPLIER_RETURN",
  "COUNT_ADJUSTMENT",
  "CORRECTION",
] as const;
export type MovementType = (typeof MOVEMENT_TYPES)[number];

/** Types a person records directly with a positive quantity; the sign comes from the type. */
export const MANUAL_MOVEMENT_TYPES = ["OPENING", "RECEIPT", "SALE", "SHRINKAGE", "CUSTOMER_RETURN", "SUPPLIER_RETURN"] as const;
export type ManualMovementType = (typeof MANUAL_MOVEMENT_TYPES)[number];

const SIGN: Record<ManualMovementType, 1 | -1> = {
  OPENING: 1,
  RECEIPT: 1,
  CUSTOMER_RETURN: 1,
  SALE: -1,
  SHRINKAGE: -1,
  SUPPLIER_RETURN: -1,
};

/** Upper bound for one movement, in base units; keeps arithmetic far from int32 limits. */
export const MAX_MOVEMENT_QTY = 1_000_000;

/** Signed ledger delta for a manual movement. `qty` must be a positive integer within bounds. */
export function signedDelta(type: ManualMovementType, qty: number): number {
  if (!Number.isSafeInteger(qty) || qty <= 0 || qty > MAX_MOVEMENT_QTY) throw new RangeError("qty must be a positive integer");
  return SIGN[type] * qty;
}

/** The stock a movement would leave, or null if it would go negative. */
export function applyDelta(onHand: number, delta: number): number | null {
  const next = onHand + delta;
  return next < 0 ? null : next;
}

/** Days without a count after which the stock figure is shown as stale. */
export const STALE_COUNT_DAYS = 7;

export function isStale(lastCountedAt: Date | null, now: Date, days = STALE_COUNT_DAYS): boolean {
  if (!lastCountedAt) return true;
  return now.getTime() - lastCountedAt.getTime() > days * 24 * 60 * 60 * 1000;
}

export type StockStatus = "UNKNOWN" | "OUT" | "LOW" | "OK";

/**
 * A plain threshold view for the inventory list. Reorder points and forecasts are M2;
 * here "low" only means at or below the owner's safety stock.
 */
export function stockStatus(onHand: number | null, safetyStock: number): StockStatus {
  if (onHand === null) return "UNKNOWN";
  if (onHand === 0) return "OUT";
  if (onHand <= safetyStock) return "LOW";
  return "OK";
}
