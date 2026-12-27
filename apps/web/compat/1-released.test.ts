import { expect, test } from "vitest";
import { receiveGoods } from "@/lib/server/services/receipts";
import { access, day, imports, inv, move, save, sell, shop } from "./common";
test("released code writes history", async () => {
  const vnd = await shop("VND", "15000", "10000");
  const usdc = await shop("USDC", "1500000", "1000001");
  const other = await shop("VND", "9000", "5000");
  for (const s of [vnd, usdc, other]) {
    await receiveGoods(await access(s), s.order.id, { deliveryRef: "D-1", lines: [{ orderLineId: s.order.lineId, qtyGood: 25, qtyDamaged: 1 }] } as never);
    await move(s, s.b, "OPENING", 30);
    await sell(s, day(3), [{ productId: s.a, qty: 5 }, { productId: s.b, qty: 2 }]);
    const wrong = await move(s, s.b, "RECEIPT", 10);
    await inv.correctMovement(await access(s), wrong.id, "typed twice");
    await imports.applyImport(await access(s), { kind: "SALES", fileName: "s.csv", content: `sku,date,qty\nA,${day(9)},4\nB,${day(9)},6` } as never);
    expect(await inv.reconcileStore(await access(s))).toEqual([]);
  }
  // a release since M3.2 records costs itself; before that, the new one fills them in
  const recordsCosts = await import("@/lib/server/services/costs").then(() => true, () => false);
  save({ vnd, usdc, other, recordsCosts });
});
