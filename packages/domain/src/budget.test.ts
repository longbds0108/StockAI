import { describe, expect, it } from "vitest";
import { planWithinBudget, spendable } from "./budget";

describe("purchasing budget", () => {
  it("spendable = available − commitments − reserve, and may be negative", () => {
    expect(spendable({ availableMinor: 100n, commitmentsMinor: 30n, reserveMinor: 20n })).toBe(50n);
    expect(spendable({ availableMinor: 10n, commitmentsMinor: 30n, reserveMinor: 0n })).toBe(-20n);
  });
  it("keeps the most urgent first, lets a cheaper one through later, and never guesses a price", () => {
    const r = planWithinBudget([{ id: "a", costMinor: 60n }, { id: "b", costMinor: 50n }, { id: "c", costMinor: null }, { id: "d", costMinor: 40n }], 100n);
    expect([...r.status]).toEqual([["a", "FITS"], ["b", "OVER"], ["c", "UNKNOWN"], ["d", "FITS"]]);
    expect(r).toMatchObject({ totalMinor: 150n, fitsMinor: 100n, unknown: 1 });
  });
  it("nothing fits a budget that is used up; without a budget nothing is marked as over", () => {
    expect(planWithinBudget([{ id: "a", costMinor: 1n }], -5n).status.get("a")).toBe("OVER");
    expect(planWithinBudget([{ id: "a", costMinor: 1n }], null).status.get("a")).toBe("FITS");
  });
});
