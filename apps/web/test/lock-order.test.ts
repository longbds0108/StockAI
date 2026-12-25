import { describe, expect, it } from "vitest";
import { getDb } from "@/lib/server/db";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { createProduct } from "@/lib/server/services/products";
import { withStoreLock } from "@/lib/server/services/procurement-common";
import { applyImport } from "@/lib/server/services/imports";
import { reconcileStore, recordMovement } from "@/lib/server/services/inventory";
import { recordDailySales } from "@/lib/server/services/sales";
import { requestForecastRun } from "@/lib/server/services/forecast";
import { makeProduct, makeStore } from "./factories";

/**
 * Lock order (ADR-004): store lock → store row → forecast queue lock. A write that changes a forecast input locks the
 * store row (revision trigger). Queueing a forecast run after that must not wait for the store lock, or it deadlocks
 * with a receipt or a daily-sales entry that holds the store lock and is about to touch the store row.
 */
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("lock order between store writes and forecast queueing", () => {
  it("a product change during a stock-changing write does not deadlock", async () => {
    const { store, owner } = await makeStore("Lock order");
    const access = await requireStoreAccess(owner, store.id, "product.create");
    const product = await makeProduct(owner, store.id, { baseUnit: "lon", packSize: 1 });

    let locked!: () => void;
    const holding = new Promise<void>((r) => (locked = r));
    const stockWrite = withStoreLock(store.id, async (tx) => {
      locked();
      await sleep(600); // the product change starts now and reaches the forecast queue
      await tx.dailySale.create({ data: { storeId: store.id, productId: product.id, date: new Date("2026-12-01T00:00:00Z"), qty: 1, source: "MANUAL", provenance: "test" } });
    });
    await holding;
    const productWrite = createProduct(access, { sku: `L-${Date.now()}`, name: "Khóa", baseUnit: "lon", packSize: 1 } as Parameters<typeof createProduct>[1]);
    const manual = requestForecastRun(access);

    const results = await Promise.allSettled([stockWrite, productWrite, manual]);
    expect(results.map((r) => (r.status === "rejected" ? String(r.reason?.message ?? r.reason).slice(0, 300) : "ok"))).toEqual(["ok", "ok", "ok"]);
    expect(await getDb().forecastRun.count({ where: { storeId: store.id, status: "QUEUED" } })).toBe(1);
  });

  it("a day's sales, movements, receipts of new stock and counts of the same products do not deadlock", async () => {
    const { store, owner } = await makeStore("Lock order 2");
    const access = await requireStoreAccess(owner, store.id, "inventory.move");
    for (let round = 1; round <= 6; round++) {
      const [a, b] = await Promise.all([1, 2].map(() => makeProduct(owner, store.id, { baseUnit: "lon", packSize: 1 })));
      for (const p of [a!, b!]) await recordMovement(access, { productId: p.id, type: "OPENING", qty: 100 });
      const day = new Date(Date.now() - round * 86_400_000).toISOString().slice(0, 10);
      const results = await Promise.allSettled([
        recordDailySales(access, { date: day, deductStock: true, lines: [{ productId: b!.id, qty: 5 }, { productId: a!.id, qty: 5 }] }),
        ...Array.from({ length: 6 }, (_, i) => recordMovement(access, { productId: (i % 2 ? a! : b!).id, type: i % 3 ? "SALE" : "RECEIPT", qty: 1 })),
        applyImport(access, { kind: "PRODUCTS", fileName: `n${round}.csv`, content: `sku,name,base_unit,opening_qty\nN${round}-1,New,lon,5\nN${round}-2,New,lon,5` }),
      ]);
      expect(results.map((r) => (r.status === "rejected" ? String(r.reason?.message ?? r.reason).slice(0, 300) : "ok"))).toEqual(results.map(() => "ok"));
    }
    expect(await reconcileStore(access)).toEqual([]);
  });
});
