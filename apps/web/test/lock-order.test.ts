import { describe, expect, it } from "vitest";
import { getDb } from "@/lib/server/db";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { createProduct } from "@/lib/server/services/products";
import { withStoreLock } from "@/lib/server/services/procurement-common";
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
});
