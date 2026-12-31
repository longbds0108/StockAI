import { drainForecastJobs } from "@stockai/forecast/job";
import { computeStoreRun } from "@stockai/forecast/db";
import { localToday } from "@stockai/forecast";
import { describe, expect, it } from "vitest";
import { getDb } from "@/lib/server/db";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { resolvePeriod, revenueSummary } from "@/lib/server/services/finance";
import { getProductForecast, requestForecastRun } from "@/lib/server/services/forecast";
import * as inv from "@/lib/server/services/inventory";
import { recordDailySales } from "@/lib/server/services/sales";
import { makeProduct, makeStore } from "./factories";

/** Sales inferred from stock counts (spec 3.1.3), from real counts and movements to the published forecast. */
const TZ = "Asia/Ho_Chi_Minh";
const db = getDb();
const today = localToday(TZ);

/**
 * History needs rows with old times; the ledger refuses edits, so the clock columns are set by a trigger-free session.
 * The rows themselves are made by the real services.
 */
async function shop() {
  const { store, owner } = await makeStore("Counts only");
  const product = await makeProduct(owner, store.id, { packSize: 1 });
  const access = await requireStoreAccess(owner, store.id, "inventory.correct");
  const at = (daysAgo: number) => new Date(Date.parse(`${today}T20:00:00+07:00`) - daysAgo * 86_400_000);
  const age = (table: "inventory_movements" | "inventory_counts", id: string, when: Date) =>
    db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`ALTER TABLE ${table} DISABLE TRIGGER USER`);
      await tx.$executeRawUnsafe(`UPDATE ${table} SET created_at = $1, ${table === "inventory_counts" ? "counted_at" : "happened_at"} = $1 WHERE id = $2::uuid`, when, id);
      await tx.$executeRawUnsafe(`ALTER TABLE ${table} ENABLE TRIGGER USER`);
    });
  const move = async (type: string, qty: number, daysAgo: number) => {
    const m = await inv.recordMovement(access, { productId: product.id, type, qty } as never);
    await age("inventory_movements", m.id, at(daysAgo));
    return m;
  };
  const count = async (qty: number, daysAgo: number) => {
    await inv.recordCount(access, { productId: product.id, countedQty: qty, expectedVersion: (await inv.getInventoryItem(access, product.id)).version });
    const c = await db.inventoryCount.findFirstOrThrow({ where: { productId: product.id }, orderBy: { createdAt: "desc" } });
    await age("inventory_counts", c.id, at(daysAgo));
    if (c.movementId) await age("inventory_movements", c.movementId, at(daysAgo));
    return c;
  };
  const compute = async () => (await computeStoreRun(db, store.id, today)).results[0]!;
  return { store, owner, product, access, move, count, compute };
}

describe("from counts to a forecast", () => {
  it("opening 100, received 50, lost 3, counted 77 after 14 days: 70 sold, 5 a day; no sale, no revenue, no stock change", async () => {
    const s = await shop();
    await s.move("OPENING", 100, 15);
    await s.move("RECEIPT", 50, 10);
    await s.move("SHRINKAGE", 3, 5);
    await s.count(77, 1);
    const before = { onHand: (await inv.getInventoryItem(s.access, s.product.id)).onHand, ledger: await db.inventoryMovement.count({ where: { storeId: s.store.id } }) };
    expect(before.onHand).toBe(77);

    await requestForecastRun(s.access);
    await drainForecastJobs({ db }, 500); // other test files may have left jobs in the queue
    const f = await getProductForecast(s.access, s.product.id);
    expect(f.result).toMatchObject({ outcome: "FORECAST", method: "INFERRED_MEAN", confidence: "LOW", dailyMean: 5 });
    expect(f.result!.quality.inferred).toEqual([expect.objectContaining({ opening: 100, received: 50, shrinkage: 3, closing: 77, inferredQty: 70, inferredDays: 14, issue: null })]);
    expect(f.historyQuality.recordedDays).toBe(0); // the history of real sales stays empty

    expect(await db.dailySale.count({ where: { storeId: s.store.id } })).toBe(0);
    expect(await db.inventoryMovement.count({ where: { storeId: s.store.id, type: "SALE" } })).toBe(0);
    expect(await db.inventoryMovement.count({ where: { storeId: s.store.id } })).toBe(before.ledger);
    expect((await inv.getInventoryItem(s.access, s.product.id)).onHand).toBe(77);
    expect((await revenueSummary(s.access, resolvePeriod({ period: "30d" }, TZ))).totals).toEqual([]);
    expect(await inv.reconcileStore(s.access)).toEqual([]);
  });

  it("a sale recorded for one of these days is taken off, whether or not it also came out of stock", async () => {
    const s = await shop();
    await s.move("OPENING", 100, 8);
    await s.count(30, 1);
    const day = new Date(Date.parse(`${today}T00:00:00Z`) - 3 * 86_400_000).toISOString().slice(0, 10);
    expect((await s.compute()).quality.inferred[0]).toMatchObject({ gone: 70, inferredQty: 70, inferredDays: 7 });
    await recordDailySales(s.access, { date: day, deductStock: false, lines: [{ productId: s.product.id, qty: 22 }] } as never);
    const r = await s.compute();
    expect(r.quality.inferred[0]).toMatchObject({ gone: 70, recordedQty: 22, recordedDays: 1, inferredQty: 48, inferredDays: 6 });
    expect(r.quality.series).toMatchObject({ recordedDays: 1, inferredDays: 6 });
  });

  it("a sale line in the ledger is part of what is gone; a corrected receipt never happened", async () => {
    const s = await shop();
    await s.move("OPENING", 100, 8);
    await s.move("SALE", 20, 4);
    const wrong = await s.move("RECEIPT", 40, 3);
    await inv.correctMovement(s.access, wrong.id, "typed by mistake");
    await s.count(65, 1);
    expect((await s.compute()).quality.inferred[0]).toMatchObject({ received: 0, gone: 35, inferredQty: 35 });
  });

  it("stock that went up without a receipt is a data problem, not negative sales", async () => {
    const s = await shop();
    await s.move("OPENING", 10, 8);
    await s.count(40, 1);
    const r = await s.compute();
    expect(r.outcome).toBe("NEEDS_INPUT");
    expect(r.quality.inferred[0]).toMatchObject({ issue: "NEGATIVE", difference: -30, inferredQty: 0 });
    expect(r.quality.anomalies.map((a) => a.code)).toContain("COUNT_NEGATIVE");
  });

  it("another store's counts are never used", async () => {
    const a = await shop();
    const b = await shop();
    await a.move("OPENING", 100, 8);
    await a.count(30, 1);
    await b.move("OPENING", 100, 8);
    expect((await a.compute()).quality.inferred).toHaveLength(1);
    expect((await b.compute()).quality.inferred).toEqual([]);
  });
});
