import { describe, expect, it } from "vitest";
import { addDays, localToday } from "@stockai/forecast";
import { drainForecastJobs, runOneForecastJob } from "@stockai/forecast/job";
import { computeStoreRun, enqueueRun, finishRun, isStale, latestDoneRun, markRunStarted, RunNotRunningError } from "@stockai/forecast/db";
import { randomUUID } from "node:crypto";
import { getDb } from "@/lib/server/db";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import * as inv from "@/lib/server/services/inventory";
import * as sales from "@/lib/server/services/sales";
import * as fc from "@/lib/server/services/forecast";
import * as products from "@/lib/server/services/products";
import { makeStore, makeProduct, expectCode } from "./factories";

// M2 hardening: settings-triggered refresh, coalescing, run ordering, superseded runs, retries, tenant isolation.
const TZ = "Asia/Ho_Chi_Minh";
const today = () => localToday(TZ);
const drain = () => drainForecastJobs({ db: getDb() }, 200);

async function setupStore() {
  const { store, owner } = await makeStore("Hardening store");
  const a = await makeProduct(owner, store.id, { sku: "COCA", name: "Coca-Cola lon 330ml", baseUnit: "lon", packSize: 24, leadDays: 3, reviewDays: 7 });
  const access = await requireStoreAccess(owner, store.id, "inventory.move");
  await inv.recordMovement(access, { productId: a.id, type: "OPENING", qty: 120 });
  for (let i = 1; i <= 30; i++) {
    await sales.recordDailySales(access, { date: addDays(today(), -i), deductStock: false, lines: [{ productId: a.id, qty: 8 + (i % 5) }] });
  }
  await drain();
  return { store, owner, a };
}

const countRuns = (storeId: string, status: string, trigger?: string) =>
  getDb().forecastRun.count({ where: { storeId, status: status as "QUEUED", ...(trigger ? { trigger: trigger as "SETTINGS_CHANGE" } : {}) } });

describe("auto-refresh when product settings change", () => {
  it("changing estimated daily sales queues exactly one SETTINGS_CHANGE run, with an audit event", async () => {
    const { store, owner, a } = await setupStore();
    const access = await requireStoreAccess(owner, store.id, "product.update");
    await products.updateProduct(access, a.id, a.version, { estimatedDailySales: "6" });
    expect(await countRuns(store.id, "QUEUED", "SETTINGS_CHANGE")).toBe(1);
    const audit = await getDb().auditEvent.count({ where: { storeId: store.id, action: "forecast.run_requested" } });
    expect(audit).toBeGreaterThanOrEqual(1);
  });

  it("several saves while the run is still QUEUED coalesce into one run", async () => {
    const { store, owner, a } = await setupStore();
    const access = await requireStoreAccess(owner, store.id, "product.update");
    const v1 = await products.updateProduct(access, a.id, a.version, { safetyStock: 5 });
    const v2 = await products.updateProduct(access, a.id, v1.version, { safetyStock: 7 });
    await products.updateProduct(access, a.id, v2.version, { leadDays: 4 });
    expect(await countRuns(store.id, "QUEUED")).toBe(1);
  });

  it("every setting that feeds the forecast queues a refresh; a rename does not", async () => {
    const { store, owner, a } = await setupStore();
    const access = await requireStoreAccess(owner, store.id, "product.update");
    let v = a.version;
    const changes: Record<string, unknown>[] = [
      { estimatedDailySales: "4" },
      { safetyStock: 9 },
      { leadDays: 5 },
      { moq: 24 },
      { reviewDays: 14 },
      { packSize: 12 },
      { active: false },
    ];
    for (const change of changes) {
      await drain();
      const before = await countRuns(store.id, "QUEUED");
      v = (await products.updateProduct(access, a.id, v, change as never)).version;
      expect(await countRuns(store.id, "QUEUED"), JSON.stringify(change)).toBe(before + 1);
      if (change.active === false) break;
    }
    await drain();
    const beforeRename = await countRuns(store.id, "QUEUED");
    await products.updateProduct(access, a.id, v, { name: "Coca-Cola (đổi tên)" });
    expect(await countRuns(store.id, "QUEUED")).toBe(beforeRename);
  });

  it("a change made while a run is RUNNING queues a new run (a running run may hold older inputs)", async () => {
    const { store, owner, a } = await setupStore();
    const access = await requireStoreAccess(owner, store.id, "product.update");
    const db = getDb();
    await db.forecastRun.create({
      data: { storeId: store.id, status: "RUNNING", trigger: "MANUAL", algorithmVersion: "x", asOf: new Date(`${today()}T00:00:00Z`), params: {}, startedAt: new Date() },
    });
    await products.updateProduct(access, a.id, a.version, { leadDays: 6 });
    expect(await countRuns(store.id, "QUEUED")).toBe(1);
    expect(await countRuns(store.id, "RUNNING")).toBe(1);
  });

  it("a stale If-Match is refused and queues nothing (the refresh is in the same transaction)", async () => {
    const { store, owner, a } = await setupStore();
    const access = await requireStoreAccess(owner, store.id, "product.update");
    await expectCode(products.updateProduct(access, a.id, a.version + 5, { leadDays: 9 }), "VERSION_CONFLICT");
    expect(await countRuns(store.id, "QUEUED")).toBe(0);
  });

  it("a manual request while a run is RUNNING starts a new run instead of reusing the running one", async () => {
    const { store, owner } = await setupStore();
    const access = await requireStoreAccess(owner, store.id, "forecast.run");
    const db = getDb();
    const running = await db.forecastRun.create({
      data: { storeId: store.id, status: "RUNNING", trigger: "MANUAL", algorithmVersion: "x", asOf: new Date(`${today()}T00:00:00Z`), params: {}, startedAt: new Date() },
    });
    const r = await fc.requestForecastRun(access);
    expect(r.reused).toBe(false);
    expect(r.runId).not.toBe(running.id);
  });

  it("a settings change in one store never queues a run in another store", async () => {
    const { store, owner, a } = await setupStore();
    const other = await makeStore("Other hardening store");
    const otherAccess = await requireStoreAccess(other.owner, other.store.id, "product.update");
    void otherAccess;
    await products.updateProduct(await requireStoreAccess(owner, store.id, "product.update"), a.id, a.version, { reviewDays: 10 });
    expect(await countRuns(other.store.id, "QUEUED")).toBe(0);
  });
});

describe("which run is the latest: revisions, not completion order (M2.1 A1)", () => {
  it("an old run that finishes after a newer one is superseded and does not replace it", async () => {
    const { store, owner, a } = await setupStore();
    const db = getDb();
    const asOf = today();
    const mk = () =>
      db.forecastRun.create({ data: { storeId: store.id, status: "QUEUED", trigger: "MANUAL", algorithmVersion: "x", asOf: new Date(`${asOf}T00:00:00Z`), params: {} } });

    // run A starts and reads the current inputs (old revision)
    const runA = await mk();
    expect(await markRunStarted(db, runA.id, store.id)).toBe(true);
    const oldSnap = await computeStoreRun(db, store.id, asOf);

    // new data arrives (revision moves), then run B reads the newer inputs and publishes first
    await inv.recordMovement(await requireStoreAccess(owner, store.id, "inventory.move"), { productId: a.id, type: "RECEIPT", qty: 3 });
    const runB = await mk();
    await markRunStarted(db, runB.id, store.id);
    const newSnap = await computeStoreRun(db, store.id, asOf);
    expect(newSnap.inputRevision).toBeGreaterThan(oldSnap.inputRevision);
    expect(await finishRun(db, { runId: runB.id, storeId: store.id, results: newSnap.results, summary: newSnap.summary, startedMs: Date.now(), inputRevision: newSnap.inputRevision, inputsAt: newSnap.inputsAt })).toBe("published");

    // now the slow run A finishes with its older snapshot: refused, nothing written
    expect(
      await finishRun(db, { runId: runA.id, storeId: store.id, results: oldSnap.results, summary: oldSnap.summary, startedMs: Date.now(), inputRevision: oldSnap.inputRevision, inputsAt: oldSnap.inputsAt }),
    ).toBe("superseded");
    expect((await db.forecastRun.findUniqueOrThrow({ where: { id: runA.id } })).status).toBe("SUPERSEDED");
    expect(await db.forecastResult.count({ where: { runId: runA.id } })).toBe(0);

    const latest = await latestDoneRun(db, store.id);
    expect(latest?.id).toBe(runB.id);
    expect((await fc.getStoreForecast(await requireStoreAccess(owner, store.id, "forecast.read"))).run?.id).toBe(runB.id);
    expect(await isStale(db, store.id)).toBe(false);
  });

  it("a change after a run read its inputs supersedes the run: nothing is published and the store is stale", async () => {
    const { store, owner, a } = await setupStore();
    const db = getDb();
    const asOf = today();
    const r = await db.forecastRun.create({ data: { storeId: store.id, status: "QUEUED", trigger: "MANUAL", algorithmVersion: "x", asOf: new Date(`${asOf}T00:00:00Z`), params: {} } });
    await markRunStarted(db, r.id, store.id);
    const snap = await computeStoreRun(db, store.id, asOf);
    await inv.recordMovement(await requireStoreAccess(owner, store.id, "inventory.move"), { productId: a.id, type: "RECEIPT", qty: 1 });
    expect(
      await finishRun(db, { runId: r.id, storeId: store.id, results: snap.results, summary: snap.summary, startedMs: Date.now(), inputRevision: snap.inputRevision, inputsAt: snap.inputsAt }),
    ).toBe("superseded");
    expect(await db.forecastResult.count({ where: { runId: r.id } })).toBe(0);
    expect(await isStale(db, store.id)).toBe(true);
    // a new run was queued for the new inputs
    expect(await db.forecastRun.count({ where: { storeId: store.id, status: "QUEUED", trigger: "DATA_CHANGE" } })).toBe(1);
  });
});

describe("worker retries and superseded runs never duplicate or overwrite", () => {
  it("a run that is no longer RUNNING refuses its results: nothing is written", async () => {
    const { store } = await setupStore();
    const db = getDb();
    const r = await db.forecastRun.create({ data: { storeId: store.id, status: "QUEUED", trigger: "MANUAL", algorithmVersion: "x", asOf: new Date(`${today()}T00:00:00Z`), params: {} } });
    // never started: finishing it must fail, and write no rows
    const c = await computeStoreRun(db, store.id, today());
    await expect(finishRun(db, { runId: r.id, storeId: store.id, results: c.results, summary: c.summary, startedMs: Date.now(), inputRevision: c.inputRevision, inputsAt: c.inputsAt })).rejects.toBeInstanceOf(RunNotRunningError);
    expect(await db.forecastResult.count({ where: { runId: r.id } })).toBe(0);
  });

  it("finishing the same run twice writes each product once; the second attempt is refused", async () => {
    const { store } = await setupStore();
    const db = getDb();
    const r = await db.forecastRun.create({ data: { storeId: store.id, status: "QUEUED", trigger: "MANUAL", algorithmVersion: "x", asOf: new Date(`${today()}T00:00:00Z`), params: {} } });
    await markRunStarted(db, r.id, store.id);
    const c = await computeStoreRun(db, store.id, today());
    const args = { runId: r.id, storeId: store.id, results: c.results, summary: c.summary, startedMs: Date.now(), inputRevision: c.inputRevision, inputsAt: c.inputsAt };
    await finishRun(db, args);
    await expect(finishRun(db, args)).rejects.toBeInstanceOf(RunNotRunningError);
    expect(await db.forecastResult.count({ where: { runId: r.id } })).toBe(c.results.length);
  });

  it("a job whose run already finished elsewhere is marked done without a retry or a second write", async () => {
    const { store } = await setupStore();
    const db = getDb();
    // a real queued run with its outbox job, as the web app creates them
    const run = await db.$transaction((tx) =>
      enqueueRun(tx, { storeId: store.id, asOf: today(), trigger: "MANUAL", requestedBy: null, dedupeKey: `test:${randomUUID()}` }),
    );
    // the run is finished by someone else before the job reaches it
    await db.forecastRun.update({ where: { id: run.id }, data: { status: "DONE", completedAt: new Date(), inputsAt: new Date(), itemCount: 0 } });
    const r = await runOneForecastJob({ db });
    expect(r).toBe("skipped");
    const job = await db.outboxJob.findFirst({ where: { aggregateId: run.id } });
    expect(job?.status).toBe("DONE");
    expect(await db.forecastResult.count({ where: { runId: run.id } })).toBe(0);
  });
});

describe("background jobs respect tenant boundaries", () => {
  it("a job computes only its own store's products and writes only its own store's rows", async () => {
    const first = await setupStore();
    const second = await makeStore("Second hardening store");
    await makeProduct(second.owner, second.store.id, { sku: "OTHER-1", name: "Sản phẩm cửa hàng khác", baseUnit: "gói", packSize: 1 });
    await fc.requestForecastRun(await requireStoreAccess(first.owner, first.store.id, "forecast.run"));
    await fc.requestForecastRun(await requireStoreAccess(second.owner, second.store.id, "forecast.run"));
    await drain();
    const db = getDb();
    const r1 = await db.forecastRun.findFirstOrThrow({ where: { storeId: first.store.id, status: "DONE" }, orderBy: { completedAt: "desc" } });
    const r2 = await db.forecastRun.findFirstOrThrow({ where: { storeId: second.store.id, status: "DONE" }, orderBy: { completedAt: "desc" } });
    const rows1 = await db.forecastResult.findMany({ where: { runId: r1.id }, select: { storeId: true, productId: true } });
    const rows2 = await db.forecastResult.findMany({ where: { runId: r2.id }, select: { storeId: true, productId: true } });
    expect(rows1.every((x) => x.storeId === first.store.id)).toBe(true);
    expect(rows2.every((x) => x.storeId === second.store.id)).toBe(true);
    const ids1 = new Set(rows1.map((x) => x.productId));
    expect(rows2.some((x) => ids1.has(x.productId))).toBe(false);
  });

  it("results cannot be written under another store's id (composite foreign key on run and store)", async () => {
    const first = await setupStore();
    const second = await makeStore("Victim hardening store");
    const db = getDb();
    const r = await db.forecastRun.create({ data: { storeId: first.store.id, status: "QUEUED", trigger: "MANUAL", algorithmVersion: "x", asOf: new Date(`${today()}T00:00:00Z`), params: {} } });
    await markRunStarted(db, r.id, first.store.id);
    const c = await computeStoreRun(db, first.store.id, today());
    // claim the run for the wrong store: must not write anything
    await expect(
      finishRun(db, { runId: r.id, storeId: second.store.id, results: c.results, summary: c.summary, startedMs: Date.now(), inputRevision: c.inputRevision, inputsAt: c.inputsAt }),
    ).rejects.toThrow();
    expect(await db.forecastResult.count({ where: { runId: r.id } })).toBe(0);
    expect((await db.forecastRun.findUniqueOrThrow({ where: { id: r.id } })).status).toBe("RUNNING");
  });
});
