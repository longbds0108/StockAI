import { describe, expect, it } from "vitest";
import { applyCost, averageCost, EMPTY_COST, lineCost, marginBps, saleAmount, setCost, type CostState, type CostStep } from "./costing";

const usdc = (units: number) => BigInt(Math.round(units * 1_000_000));
const bought = (delta: number, minor: bigint, currency = "USDC"): CostStep => ({ type: "RECEIPT", delta, cost: { currency, minor, basis: "PURCHASE_ORDER" } });
const run = (steps: CostStep[], from: CostState = EMPTY_COST) => {
  let s = from;
  const entries = steps.map((x) => {
    const r = applyCost(s, x);
    s = r.state;
    return r.entry;
  });
  return { s, entries };
};

describe("moving weighted average cost", () => {
  it("the example of the brief: 100 at 2 USDC, then 50 at 3 USDC = 350 USDC, about 2.333333 each", () => {
    const { s } = run([bought(100, usdc(200)), bought(50, usdc(150))]);
    expect(s).toMatchObject({ qty: 150, value: usdc(350), currency: "USDC", gap: null });
    expect(averageCost(s)).toBe(2_333_333n);
  });

  it("a sale takes the average and does not change it", () => {
    const { s, entries } = run([bought(100, usdc(200)), bought(50, usdc(150)), { type: "SALE", delta: -30 }]);
    expect(entries[2]).toEqual({ delta: -30, valueDelta: -usdc(70), currency: "USDC", basis: "AVERAGE" });
    expect(s).toMatchObject({ qty: 120, value: usdc(280) });
    expect(averageCost(s)).toBe(2_333_333n);
  });

  it("no rounding drift: selling a value that does not divide, one unit at a time, ends at exactly zero", () => {
    let s = run([bought(7, 10_000n, "VND")]).s;
    let out = 0n;
    for (let i = 0; i < 7; i++) {
      const r = applyCost(s, { type: "SALE", delta: -1 });
      out -= r.entry.valueDelta!;
      s = r.state;
      expect(s.value! >= 0n).toBe(true);
    }
    expect([s.qty, s.value, out]).toEqual([0, 0n, 10_000n]);
  });

  it("stays exact above what a JavaScript number can hold", () => {
    const { s } = run([bought(3, 9_007_199_254_740_993n), { type: "SALE", delta: -1 }]);
    expect(s.value).toBe(6_004_799_503_160_662n);
  });

  it("missing cost makes the value unknown, not zero, until the shelf is empty", () => {
    const a = run([{ type: "OPENING", delta: 10 }]);
    expect(a.s).toMatchObject({ qty: 10, value: null, gap: "COST_MISSING" });
    expect(averageCost(a.s)).toBeNull();
    const b = run([bought(5, 500n, "VND"), { type: "SALE", delta: -4 }], a.s);
    expect(b.entries[0]).toMatchObject({ valueDelta: 500n, basis: "PURCHASE_ORDER" }); // the purchase itself is known
    expect(b.entries[1]).toMatchObject({ valueDelta: null, basis: "UNKNOWN" });
    expect(b.s.value).toBeNull();
    const c = run([{ type: "SALE", delta: -11 }, bought(2, 300n, "VND")], b.s);
    expect(c.s).toMatchObject({ qty: 2, value: 300n, currency: "VND", gap: null });
  });

  it("a person can enter the cost of the stock on hand, also per case", () => {
    const { s } = run([{ type: "OPENING", delta: 30 }]);
    const r = setCost(s, { currency: "VND", minor: 170_000n }, 24);
    expect(r.state).toMatchObject({ qty: 30, value: 212_500n, currency: "VND", gap: null });
    expect(r.valueDelta).toBeNull();
    expect(setCost(r.state, { currency: "VND", minor: 7_000n }, 1).valueDelta).toBe(-2_500n);
    expect(() => setCost(EMPTY_COST, { currency: "VND", minor: 1n }, 1)).toThrow(RangeError);
  });

  it("two currencies are never added", () => {
    const { s, entries } = run([bought(10, usdc(10)), bought(10, 250_000n, "VND")]);
    expect(entries[1]).toMatchObject({ valueDelta: 250_000n, currency: "VND" });
    expect(s).toMatchObject({ qty: 20, value: null, currency: null, gap: "MIXED_CURRENCY" });
    // an empty shelf can start again in another currency
    expect(run([bought(10, usdc(10)), { type: "SALE", delta: -10 }, bought(1, 25_000n, "VND")]).s).toMatchObject({ value: 25_000n, currency: "VND" });
  });

  it("returns and count differences use the average, also after stock ran out", () => {
    const { s, entries } = run([bought(4, 1_000n, "VND"), { type: "COUNT_ADJUSTMENT", delta: 1 }, { type: "SALE", delta: -5 }, { type: "CUSTOMER_RETURN", delta: 2 }]);
    expect(entries.map((e) => e.valueDelta)).toEqual([1_000n, 250n, -1_250n, 500n]);
    expect(s).toMatchObject({ qty: 2, value: 500n });
    expect(run([{ type: "COUNT_ADJUSTMENT", delta: -1 }, { type: "SHRINKAGE", delta: -1 }], s).entries.map((e) => e.valueDelta)).toEqual([-250n, -250n]);
  });

  it("a correction gives back exactly what the movement took or added", () => {
    const wrong = run([bought(10, 1_000n, "VND"), bought(10, 3_000n, "VND"), { type: "CORRECTION", delta: -10, reverses: { currency: "VND", minor: 3_000n } }]);
    expect(wrong.s).toMatchObject({ qty: 10, value: 1_000n });
    const sale = run([bought(3, 1_000n, "VND"), { type: "SALE", delta: -1 }, { type: "CORRECTION", delta: 1, reverses: { currency: "VND", minor: -333n } }]);
    expect(sale.s).toMatchObject({ qty: 3, value: 1_000n });
    // most of the goods were already sold: the value never goes below zero
    const late = run([bought(10, 100n, "VND"), bought(10, 9_900n, "VND"), { type: "SALE", delta: -9 }, { type: "CORRECTION", delta: -10, reverses: { currency: "VND", minor: 9_900n } }]);
    expect(late.s.value! >= 0n).toBe(true);
    expect(late.s.qty).toBe(1);
  });

  it("negative stock is refused", () => {
    expect(() => applyCost(EMPTY_COST, { type: "SALE", delta: -1 })).toThrow(RangeError);
    expect(() => applyCost(EMPTY_COST, { type: "SALE", delta: 0 })).toThrow(RangeError);
  });

  it("any mix of known movements: the entries always add up to the value", () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) % n;
    let s = EMPTY_COST;
    let sum = 0n;
    for (let i = 0; i < 2_000; i++) {
      const out = s.qty > 0 && rnd(2) === 0;
      const step: CostStep = out ? { type: "SALE", delta: -(1 + rnd(s.qty)) } : bought(1 + rnd(50), BigInt(rnd(1_000_000)));
      const r = applyCost(s, step);
      s = r.state;
      sum += r.entry.valueDelta!;
      expect(s.value).toBe(sum);
      expect(sum >= 0n && (s.qty > 0 || sum === 0n)).toBe(true);
    }
  });
});

describe("amounts", () => {
  it("an invoice line with a decimal quantity is exact", () => {
    expect(lineCost(100_001n, 1.5)).toBe(150_002n);
    expect(lineCost(100n, 24)).toBe(2_400n);
    expect(lineCost(10n, 0.1)).toBe(1n);
    expect(() => lineCost(1n, "1e3")).toThrow(RangeError);
  });

  it("sale amounts and margin", () => {
    expect(saleAmount(1_250_000n, 3, 250_000n)).toEqual({ gross: 3_750_000n, discount: 250_000n, net: 3_500_000n });
    expect(() => saleAmount(10n, 1, 11n)).toThrow(RangeError);
    expect(marginBps(400n, 100n)).toBe(2_500);
    expect(marginBps(300n, -100n)).toBe(-3_333);
    expect(marginBps(0n, 0n)).toBeNull();
  });
});
