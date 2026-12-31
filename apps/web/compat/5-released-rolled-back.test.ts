import { expect, test } from "vitest";
import { getProduct, updateProduct } from "@/lib/server/services/products";
import { access, day, imports, inv, load, move, order, sell } from "./common";
import { receiveGoods } from "@/lib/server/services/receipts";
test("application rolled back: the released code works on a database with prices and costs", async () => {
  const s = load();
  for (const [x, cur, unit] of [[s.vnd, "VND", "12000"], [s.usdc, "USDC", "1200000"]] as const) {
    const a = await access(x);
    await sell(x, day(1), [{ productId: x.a, qty: 3 }]);
    const o = await order(x, x.a, 10, unit, cur);
    await receiveGoods(a, o.id, { deliveryRef: "R-1", lines: [{ orderLineId: o.lineId, qtyGood: 10 }] } as never);
    const p = await getProduct(a, x.a);
    await updateProduct(a, x.a, p.version, { priceMinor: "99", priceCurrency: "USDC" } as never); // a new price is USDC in every store
    await imports.applyImport(a, { kind: "SALES", fileName: "r.csv", content: `sku,date,qty\nB,${day(12)},1` } as never);
    await move(x, x.b, "SALE", 1);
    expect(await inv.reconcileStore(a)).toEqual([]);
  }
});
