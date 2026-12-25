import { expect, test } from "vitest";
import * as costs from "@/lib/server/services/costs";
import * as fin from "@/lib/server/services/finance";
import { receiveGoods } from "@/lib/server/services/receipts";
import { access, day, load, sell } from "./common";
const P = () => fin.resolvePeriod({ period: "30d" }, "Asia/Ho_Chi_Minh");
test("new code: old history is incomplete, never zero; filled in, the figures are exact", async () => {
  const s = load();
  for (const [x, cur, unitCost, price] of [[s.vnd, "VND", 10_000n, 15_000n], [s.usdc, "USDC", 1_000_001n, 1_500_000n]] as const) {
    const a = await access(x);
    const r0 = await fin.revenueSummary(a, P());
    expect(r0).toMatchObject({ totals: [], quality: { status: "INCOMPLETE", linesWithoutPrice: 5 } });
    expect((await fin.inventoryValuation(a)).quality).toMatchObject({ status: "INCOMPLETE", productsToSync: 2 });
    await costs.syncStoreCosts(a);
    // A: 25 received at the order price, 5 + 3 sold. B: opening stock, no recorded cost
    const v = await fin.inventoryValuation(a);
    expect(v.totals).toEqual([{ currency: cur, minor: (17n * unitCost).toString() }]);
    expect(v.missing.map((m) => m.productId)).toEqual([x.b]);
    // the rest of the order arrives, then a sale at a known price
    await receiveGoods(a, x.order.id, { deliveryRef: "D-2", lines: [{ orderLineId: x.order.lineId, qtyGood: 15 }] } as never);
    await sell(x, day(0), [{ productId: x.a, qty: 7, unitPriceMinor: price.toString(), currency: cur, discountMinor: "1000" }]);
    const today = await fin.revenueSummary(a, fin.resolvePeriod({ period: "today" }, "Asia/Ho_Chi_Minh"));
    const revenue = 7n * price - 1000n;
    expect(today.totals).toMatchObject([{ currency: cur, revenueMinor: revenue.toString(), cogsMinor: (7n * unitCost).toString(), grossProfitMinor: (revenue - 7n * unitCost).toString() }]);
    expect((await fin.inventoryValuation(a)).totals).toEqual([{ currency: cur, minor: (25n * unitCost).toString() }]);
    await fin.fillMissingPrices(a, { productId: x.a, from: day(29), to: day(0), unitPriceMinor: price.toString(), currency: cur as never });
    expect(await costs.reconcileCosts(a)).toEqual([]);
  }
  // the other store saw none of it
  expect((await fin.revenueSummary(await access(s.other), P())).totals).toEqual([]);
});
