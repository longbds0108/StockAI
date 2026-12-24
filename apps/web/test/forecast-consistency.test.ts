import { describe, expect, it } from "vitest";
import { addDays, localToday } from "@stockai/forecast";
import { drainForecastJobs, runOneForecastJob } from "@stockai/forecast/job";
import { activeRun, computeStoreRun, finishRun, isStale, markRunStarted } from "@stockai/forecast/db";
import { randomUUID } from "node:crypto";
import { getDb } from "@/lib/server/db";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import * as inv from "@/lib/server/services/inventory";
import * as sales from "@/lib/server/services/sales";
import * as fc from "@/lib/server/services/forecast";
import * as products from "@/lib/server/services/products";
import { makeStore, makeProduct } from "./factories";

// M2.1 A1: a write that starts before a run reads its inputs and commits after the reads must never be lost.
const TZ = "Asia/Ho_Chi_Minh";
const today = () => localToday(TZ);
const drain = () => drainForecastJobs({ db: getDb() }, 200);

async function setupStore() {
  const { store, owner } = await makeStore("Consistency store");
  const a = await makeProduct(owner, store.id, { sku: "MILK", name: "Sữa tươi 1L", baseUnit: "hộp", packSize: 12, leadDays: 2, reviewDays: 7 });
  const access = await requireStoreAccess(owner, store.id, "inventory.move");
  await inv.recordMovement(access, { productId: a.id, type: "OPENING", qty: 200 });
  for (let i = 1; i <= 30; i++) {
    await sales.recordDailySales(access, { date: addDays(today(), -i), deductStock: false, lines: [{ productId: a.id, qty: 6 + (i % 4) }] });
  }
  await drain();
  return { store, owner, a };
}

describe("forecast data consistency (A1)", () => {
  it("a sale that commits after the run read its inputs is not silently lost", async () => {
    const { store, owner, a } = await setupStore();
    const db = getDb();
    const forecaster = await requireStoreAccess(owner, store.id, "forecast.run");

    // the run that will race with the writer: its inputs are read while the writer is still open
    const first = await fc.requestForecastRun(forecaster);
    // every sales row of this store lies inside the 365-day lookback window
    const salesBefore = await db.dailySale.count({ where: { storeId: store.id } });

    // the writer starts a transaction and inserts a sale BEFORE the run reads, and commits AFTER the run has read
    const day = addDays(today(), -40);
    let inserted!: () => void;
    const insertedSignal = new Promise<void>((r) => (inserted = r));
    let commitNow!: () => void;
    const commitSignal = new Promise<void>((r) => (commitNow = r));
    const writer = db.$transaction(
      async (tx) => {
        await tx.dailySale.create({
          data: { storeId: store.id, productId: a.id, date: new Date(`${day}T00:00:00Z`), qty: 50, source: "MANUAL", provenance: `manual:${randomUUID()}`, snapshotVersion: 1 },
        });
        inserted();
        await commitSignal;
      },
      { timeout: 60_000, maxWait: 10_000 },
    );
    await insertedSignal;

    // the worker reads (without the writer's row: it is not committed), then the writer commits, then the worker publishes
    const outcome = await runOneForecastJob({
      db,
      afterCompute: async () => {
        commitNow();
        await writer;
      },
    });
    expect(outcome).not.toBe("failed");

    const run = await db.forecastRun.findUniqueOrThrow({ where: { id: first.runId }, select: { status: true, dataSummary: true } });
    // Either the run was published with the sale (it could read it) or it was refused and superseded.
    // Publishing a result that misses the committed sale and reporting the store as up to date is the bug.
    const published = run.status === "DONE";
    if (published) {
      expect((run.dataSummary as { salesRows: number }).salesRows).toBe(salesBefore + 1);
    } else {
      expect(run.status).toBe("SUPERSEDED");
      // the store must be reported as needing a new run, and a new run must be queued or running
      expect(await isStale(db, store.id)).toBe(true);
      expect(await activeRun(db, store.id)).not.toBeNull();
    }

    // after the store has settled, the latest result includes the committed sale and the store is not stale
    await drain();
    const latest = await fc.getStoreForecast(await requireStoreAccess(owner, store.id, "forecast.read"));
    expect(latest.run).not.toBeNull();
    const latestRun = await db.forecastRun.findUniqueOrThrow({ where: { id: latest.run!.id }, select: { dataSummary: true } });
    expect((latestRun.dataSummary as { salesRows: number }).salesRows).toBe(salesBefore + 1);
    expect(latest.stale).toBe(false);
  });
});

const revisionOf = async (storeId: string) => (await getDb().store.findUniqueOrThrow({ where: { id: storeId }, select: { dataRevision: true } })).dataRevision;

describe("every write that changes a forecast input moves the store revision (A1)", () => {
  it("sales, movements, counts, settings and new products each move it; a rename and a rolled-back write do not", async () => {
    const { store, owner, a } = await setupStore();
    const db = getDb();
    const inventory = await requireStoreAccess(owner, store.id, "inventory.move");
    const editor = await requireStoreAccess(owner, store.id, "product.update");
    let rev = await revisionOf(store.id);
    const bump = async (label: string, fn: () => Promise<unknown>) => {
      await fn();
      const next = await revisionOf(store.id);
      expect(next, label).toBeGreaterThan(rev);
      rev = next;
    };
    const noBump = async (label: string, fn: () => Promise<unknown>) => {
      await fn();
      expect(await revisionOf(store.id), label).toBe(rev);
    };
    const versionOf = async (productId: string) => (await db.product.findUniqueOrThrow({ where: { id: productId }, select: { version: true } })).version;

    await bump("daily sale", () => sales.recordDailySales(inventory, { date: addDays(today(), -40), deductStock: false, lines: [{ productId: a.id, qty: 3 }] }));
    await bump("stock movement", () => inv.recordMovement(inventory, { productId: a.id, type: "RECEIPT", qty: 2 }));
    const balance = await db.inventoryBalance.findUniqueOrThrow({ where: { productId_storeId: { productId: a.id, storeId: store.id } }, select: { version: true } });
    await bump("stock count", () => inv.recordCount(inventory, { productId: a.id, countedQty: 10, expectedVersion: balance.version }));
    await bump("forecast setting", async () => products.updateProduct(editor, a.id, await versionOf(a.id), { safetyStock: 11 }));
    await noBump("rename (not a forecast input)", async () => products.updateProduct(editor, a.id, await versionOf(a.id), { name: "Sữa tươi 1L (đổi tên)" }));
    await bump("new product", () => makeProduct(owner, store.id, { sku: `NEW-${randomUUID().slice(0, 8)}`, name: "Hàng mới", baseUnit: "cái", packSize: 1 }));

    // a write that is rolled back moves nothing
    await expect(
      db.$transaction(async (tx) => {
        await tx.dailySale.create({ data: { storeId: store.id, productId: a.id, date: new Date(`${addDays(today(), -41)}T00:00:00Z`), qty: 9, source: "MANUAL", provenance: `manual:${randomUUID()}`, snapshotVersion: 1 } });
        throw new Error("rolled back on purpose");
      }),
    ).rejects.toThrow("rolled back on purpose");
    expect(await revisionOf(store.id)).toBe(rev);
  });
});

describe("publication is atomic with the revision check (A1)", () => {
  it("a run waits for a writer that is still open, then refuses its old snapshot", async () => {
    const { store, owner, a } = await setupStore();
    const db = getDb();
    const { runId } = await fc.requestForecastRun(await requireStoreAccess(owner, store.id, "forecast.run"));
    expect(await markRunStarted(db, runId, store.id)).toBe(true);
    const snap = await computeStoreRun(db, store.id, today());

    // a writer changes an input and stays open
    let opened!: () => void;
    const openedSignal = new Promise<void>((r) => (opened = r));
    let commit!: () => void;
    const commitSignal = new Promise<void>((r) => (commit = r));
    const writer = db.$transaction(
      async (tx) => {
        await tx.dailySale.create({ data: { storeId: store.id, productId: a.id, date: new Date(`${addDays(today(), -42)}T00:00:00Z`), qty: 7, source: "MANUAL", provenance: `manual:${randomUUID()}`, snapshotVersion: 1 } });
        opened();
        await commitSignal;
      },
      { timeout: 60_000, maxWait: 10_000 },
    );
    await openedSignal;

    let settled = false;
    const publishing = finishRun(db, { runId, storeId: store.id, results: snap.results, summary: snap.summary, startedMs: Date.now(), inputRevision: snap.inputRevision, inputsAt: snap.inputsAt }).then((o) => {
      settled = true;
      return o;
    });
    await new Promise((r) => setTimeout(r, 500));
    expect(settled).toBe(false); // the check waits behind the writer's lock; it cannot pass unnoticed

    commit();
    await writer;
    expect(await publishing).toBe("superseded");
    expect(await db.forecastResult.count({ where: { runId } })).toBe(0);
    expect((await db.forecastRun.findUniqueOrThrow({ where: { id: runId } })).status).toBe("SUPERSEDED");
  });
});
