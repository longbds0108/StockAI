import { divRound } from "@stockai/shared/currency";
import type { MovementType } from "./inventory";

/**
 * Moving weighted average cost (M3.2 hardening). Pure functions on whole minor units.
 *
 * The state of a product is its quantity and the TOTAL cost of that quantity. The average is a fraction (value / qty)
 * and is never stored rounded, so nothing drifts: what goes out is rounded once, stays inside the total, and the last
 * unit takes whatever is left. The sum of all entries always equals the value.
 *
 * A cost that nobody recorded is UNKNOWN, never zero: while units without a cost are in stock, the value of the
 * product is unknown until a person enters it or the stock runs out. Costs in two currencies are never added.
 */
export type Money = { currency: string; minor: bigint };
export type CostGap = "COST_MISSING" | "MIXED_CURRENCY";

export type CostState = {
  qty: number;
  /** total cost of the units on hand; null = unknown */
  value: bigint | null;
  currency: string | null;
  gap: CostGap | null;
  /** the last known average as a fraction, kept when stock runs out so that returned goods can be valued */
  lastValue: bigint | null;
  lastQty: number | null;
};

export const EMPTY_COST: CostState = { qty: 0, value: 0n, currency: null, gap: null, lastValue: null, lastQty: null };

/** Where the cost of an entry comes from. */
export type CostBasis = "PURCHASE_ORDER" | "INVOICE" | "ENTERED" | "AVERAGE" | "REVERSAL" | "UNKNOWN";

export type CostStep = {
  type: MovementType;
  delta: number;
  /** goods in: what this quantity cost in total, when it is recorded */
  cost?: (Money & { basis: "PURCHASE_ORDER" | "INVOICE" | "ENTERED" }) | null;
  /** corrections: the signed cost effect of the movement being reversed, when it is known */
  reverses?: Money | null;
};

export type CostEntry = { delta: number; valueDelta: bigint | null; currency: string | null; basis: CostBasis };

const share = (value: bigint, units: number, qty: number) => divRound(value * BigInt(units), BigInt(qty));

const unknown = (qty: number, gap: CostGap): CostState => ({ qty, value: null, currency: null, gap, lastValue: null, lastQty: null });
const known = (qty: number, value: bigint, currency: string): CostState =>
  ({ qty, value, currency, gap: null, ...(qty > 0 ? { lastValue: value, lastQty: qty } : { lastValue: null, lastQty: null }) });

/** Applies one stock movement. Throws on negative stock: the ledger refuses it before this point. */
export function applyCost(s: CostState, step: CostStep): { state: CostState; entry: CostEntry } {
  const { delta } = step;
  const qty = s.qty + delta;
  if (!Number.isSafeInteger(delta) || delta === 0) throw new RangeError("a movement must change stock");
  if (qty < 0) throw new RangeError("stock cannot be negative");
  return delta > 0 ? goodsIn(s, step, qty) : goodsOut(s, step, qty);
}

function goodsIn(s: CostState, step: CostStep, qty: number): { state: CostState; entry: CostEntry } {
  const { delta } = step;
  let cost: Money | null = step.cost ?? null;
  let basis: CostBasis = step.cost?.basis ?? "UNKNOWN";
  if (!cost && step.type === "CORRECTION" && step.reverses) {
    cost = { currency: step.reverses.currency, minor: -step.reverses.minor };
    basis = "REVERSAL";
  }
  // goods that come back or turn up in a count take the current average, or the last one if stock had run out
  if (!cost && step.type !== "RECEIPT" && step.type !== "OPENING" && s.currency && s.lastValue !== null && s.lastQty) {
    cost = { currency: s.currency, minor: share(s.lastValue, delta, s.lastQty) };
    basis = "AVERAGE";
  }
  const entry: CostEntry = { delta, valueDelta: cost?.minor ?? null, currency: cost?.currency ?? null, basis };
  if (s.value === null) return { state: unknown(qty, s.gap ?? "COST_MISSING"), entry };
  if (!cost) return { state: unknown(qty, "COST_MISSING"), entry };
  if (s.qty === 0) return { state: known(qty, cost.minor, cost.currency), entry };
  if (s.currency !== cost.currency) return { state: unknown(qty, "MIXED_CURRENCY"), entry };
  return { state: known(qty, s.value + cost.minor, cost.currency), entry };
}

function goodsOut(s: CostState, step: CostStep, qty: number): { state: CostState; entry: CostEntry } {
  const { delta } = step;
  if (s.value === null || !s.currency) {
    // an empty shelf has a known value again: zero
    return { state: qty === 0 ? EMPTY_COST : unknown(qty, s.gap ?? "COST_MISSING"), entry: { delta, valueDelta: null, currency: null, basis: "UNKNOWN" } };
  }
  let out = qty === 0 ? s.value : share(s.value, -delta, s.qty);
  let basis: CostBasis = "AVERAGE";
  // taking back a receipt removes what it had added, as long as that much is still there
  if (step.type === "CORRECTION" && qty > 0 && step.reverses?.currency === s.currency && step.reverses.minor <= s.value) {
    out = step.reverses.minor;
    basis = "REVERSAL";
  }
  const state = known(qty, s.value - out, s.currency);
  return {
    state: qty === 0 ? { ...state, lastValue: s.value, lastQty: s.qty } : state,
    entry: { delta, valueDelta: -out, currency: s.currency, basis },
  };
}

/** A person enters what the stock on hand cost: `minor` for every `perUnits` units. Replaces the value, not the quantity. */
export function setCost(s: CostState, cost: Money, perUnits: number): { state: CostState; valueDelta: bigint | null } {
  if (s.qty <= 0) throw new RangeError("no stock to value");
  if (cost.minor < 0n || !Number.isSafeInteger(perUnits) || perUnits <= 0) throw new RangeError("invalid cost");
  const value = share(cost.minor, s.qty, perUnits);
  return { state: known(s.qty, value, cost.currency), valueDelta: s.value !== null && s.currency === cost.currency ? value - s.value : null };
}

/** Average cost of one unit, rounded to the minor unit for display; null when unknown or nothing is in stock. */
export const averageCost = (s: Pick<CostState, "qty" | "value">): bigint | null => (s.value === null || s.qty <= 0 ? null : share(s.value, 1, s.qty));

/** Cost of `qty` invoice units at `unitMinor` each. The quantity may be a decimal (1.5 cases): exact, then rounded once. */
export function lineCost(unitMinor: bigint, qty: number | string): bigint {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(String(qty));
  if (!m) throw new RangeError("invalid quantity");
  const frac = m[2] ?? "";
  return divRound(unitMinor * BigInt(m[1]! + frac), 10n ** BigInt(frac.length));
}

/* ---------------- revenue and gross profit ---------------- */

/** unit price × quantity − discount. The discount can never be more than the sale. */
export function saleAmount(unitMinor: bigint, qty: number, discountMinor = 0n): { gross: bigint; discount: bigint; net: bigint } {
  const gross = unitMinor * BigInt(qty);
  if (unitMinor < 0n || qty < 0 || discountMinor < 0n || discountMinor > gross) throw new RangeError("invalid sale amount");
  return { gross, discount: discountMinor, net: gross - discountMinor };
}

/** Gross margin in hundredths of a percent (2,500 = 25.00%); null when there is no revenue to divide by. */
export const marginBps = (revenue: bigint, grossProfit: bigint): number | null => (revenue <= 0n ? null : Number(divRound(grossProfit * 10_000n, revenue)));
