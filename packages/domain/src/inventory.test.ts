import { describe, expect, it } from "vitest";
import { applyDelta, isStale, MAX_MOVEMENT_QTY, signedDelta, stockStatus } from "./inventory";

describe("signedDelta", () => {
  it("takes the sign from the movement type", () => {
    expect(signedDelta("OPENING", 30)).toBe(30);
    expect(signedDelta("RECEIPT", 48)).toBe(48);
    expect(signedDelta("CUSTOMER_RETURN", 2)).toBe(2);
    expect(signedDelta("SALE", 5)).toBe(-5);
    expect(signedDelta("SHRINKAGE", 1)).toBe(-1);
    expect(signedDelta("SUPPLIER_RETURN", 3)).toBe(-3);
  });

  it("rejects zero, negative, fractional and oversized quantities", () => {
    for (const q of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, MAX_MOVEMENT_QTY + 1]) {
      expect(() => signedDelta("RECEIPT", q)).toThrow(RangeError);
    }
    expect(signedDelta("RECEIPT", MAX_MOVEMENT_QTY)).toBe(MAX_MOVEMENT_QTY);
  });
});

describe("applyDelta", () => {
  it("never produces negative stock", () => {
    expect(applyDelta(30, 48)).toBe(78);
    expect(applyDelta(5, -5)).toBe(0);
    expect(applyDelta(5, -6)).toBeNull();
  });

  it("the golden flow sums to 102 (spec §12.1)", () => {
    let onHand = 0;
    for (const d of [signedDelta("OPENING", 30), signedDelta("RECEIPT", 48), signedDelta("RECEIPT", 24)]) onHand = applyDelta(onHand, d)!;
    expect(onHand).toBe(102);
  });
});

describe("stale and status", () => {
  const now = new Date("2026-12-24T00:00:00Z");
  it("is stale without a count or after 7 days", () => {
    expect(isStale(null, now)).toBe(true);
    expect(isStale(new Date("2026-12-17T00:00:00Z"), now)).toBe(false);
    expect(isStale(new Date("2026-12-16T23:59:59Z"), now)).toBe(true);
  });
  it("classifies stock against safety stock only", () => {
    expect(stockStatus(null, 20)).toBe("UNKNOWN");
    expect(stockStatus(0, 20)).toBe("OUT");
    expect(stockStatus(20, 20)).toBe("LOW");
    expect(stockStatus(21, 20)).toBe("OK");
  });
});
