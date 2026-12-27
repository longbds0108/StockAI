import { expect, test } from "vitest";
import * as costs from "@/lib/server/services/costs";
import * as fin from "@/lib/server/services/finance";
import { access, day, load } from "./common";
test("new code again: everything entered before the rollback is there, the gap is caught up", async () => {
  const s = load();
  for (const [x, cur, unitCost, price, later] of [[s.vnd, "VND", 10_000n, 15_000n, 12_000n], [s.usdc, "USDC", 1_000_001n, 1_500_000n, 1_200_000n]] as const) {
    const a = await access(x);
    const today = await fin.revenueSummary(a, fin.resolvePeriod({ period: "today" }, "Asia/Ho_Chi_Minh"));
    const revenue = 7n * price - 1000n;
    // the released code sold one B from the stock ledger only: reported, and the day's profit is withheld
    expect(today).toMatchObject({ totals: [{ revenueMinor: revenue.toString(), cogsMinor: null }], quality: { status: "INCOMPLETE", stockOnlySales: 1, linesWithoutPrice: 0 } });
    // what was entered before the rollback is unchanged; costs in dong are never taken from revenue in USDC
    expect(today.products).toMatchObject([{ productId: x.a, qty: 7, revenueMinor: revenue.toString(), ...(cur === "USDC" ? { cogsMinor: (7n * unitCost).toString(), grossProfitMinor: (revenue - 7n * unitCost).toString() } : { cogsMinor: null, grossProfitMinor: null }) }]);
    expect((await fin.inventoryValuation(a)).quality.productsToSync).toBe(s.recordsCosts ? 0 : 2);
    await costs.syncStoreCosts(a);
    // 25 left, 3 sold by the old release, then 10 bought at the later price
    expect((await fin.inventoryValuation(a)).totals).toEqual([{ currency: cur, minor: (22n * unitCost + 10n * later).toString() }]);
    // the sale made while rolled back has no price: reported, and not taken from the changed shelf price
    const y = await fin.revenueSummary(a, fin.resolvePeriod({ from: day(1), to: day(1) }, "Asia/Ho_Chi_Minh"));
    expect(y).toMatchObject({ totals: [], quality: { status: "INCOMPLETE", linesWithoutPrice: 1, linesWithoutCost: 0 } });
    expect(await costs.reconcileCosts(a)).toEqual([]);
  }
  const o = await access(s.other);
  await costs.syncStoreCosts(o);
  expect(await costs.reconcileCosts(o)).toEqual([]);
});
