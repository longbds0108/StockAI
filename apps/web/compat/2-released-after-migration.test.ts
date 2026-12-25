import { expect, test } from "vitest";
import { getProduct, updateProduct } from "@/lib/server/services/products";
import { access, day, inv, load, move, sell } from "./common";
test("released code keeps working on the migrated database", async () => {
  const s = load();
  for (const x of [s.vnd, s.usdc]) {
    const a = await access(x);
    await sell(x, day(2), [{ productId: x.a, qty: 3 }]);
    await move(x, x.b, "SHRINKAGE", 1);
    await inv.recordCount(a, { productId: x.b, countedQty: 26, expectedVersion: (await inv.getInventoryItem(a, x.b)).version, reason: "count" } as never);
    const p = await getProduct(a, x.a);
    await updateProduct(a, x.a, p.version, { name: "Renamed by the old release" } as never);
    expect((await inv.listInventory(a, { limit: 50 } as never)).items.length).toBe(2);
    expect((await inv.listMovements(a, x.a, { limit: 50 } as never)).items.length).toBeGreaterThan(1);
    expect(await inv.reconcileStore(a)).toEqual([]);
  }
});
