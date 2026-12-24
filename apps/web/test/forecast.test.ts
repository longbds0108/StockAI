import { describe, expect, it } from "vitest";
import { addDays, localToday } from "@stockai/forecast";
import { drainForecastJobs, failExhaustedRuns, scheduleForecasts } from "@stockai/forecast/job";
import { computeRun, finishRun, loadInputs } from "@stockai/forecast/db";
import { getDb } from "@/lib/server/db";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import * as inv from "@/lib/server/services/inventory";
import * as sales from "@/lib/server/services/sales";
import * as fc from "@/lib/server/services/forecast";
import { makeStore, makeProduct, addMemberDirect, expectCode } from "./factories";

// The job queue is global. Every test drains the whole queue (not one job), so no test reads another's leftovers.
const TZ = "Asia/Ho_Chi_Minh";
const today = () => localToday(TZ);
const drain = () => drainForecastJobs({ db: getDb() }, 200);

type Owner = Awaited<ReturnType<typeof makeStore>>["owner"];

/** One manual sales entry per day through the real sales service (no stock deduction). */
async function seedSales(owner: Owner, storeId: string, productId: string, days: number, qtyOf: (i: number) => number) {
  for (let i = 1; i <= days; i++) {
    const access = await requireStoreAccess(owner, storeId, "inventory.move");
    await sales.recordDailySales(access, { date: addDays(today(), -i), deductStock: false, lines: [{ productId, qty: qtyOf(i) }] });
  }
}

async function setupStore(withHistory = true) {
  const { store, owner } = await makeStore("Forecast store");
  const a = await makeProduct(owner, store.id, { sku: "COCA", name: "Coca-Cola lon 330ml", baseUnit: "lon", packSize: 24, leadDays: 3, reviewDays: 7 });
  const access = await requireStoreAccess(owner, store.id, "inventory.move");
  await inv.recordMovement(access, { productId: a.id, type: "OPENING", qty: 120 });
  if (withHistory) await seedSales(owner, store.id, a.id, 30, (i) => 8 + (i % 5));
  // creating the product queued a SETTINGS_CHANGE run (auto-refresh). Let the worker finish it so each test
  // starts with no queued run of its own.
  await drain();
  return { store, owner, a };
}

const managerOf = (owner: Owner, storeId: string) => requireStoreAccess(owner, storeId, "forecast.run");

describe("forecast runs: request → worker → immutable results", () => {
  it("a request is queued; the worker computes it; results are readable and frozen", async () => {
    const { store, owner, a } = await setupStore();
    const access = await managerOf(owner, store.id);
    const first = await fc.requestForecastRun(access);
    expect(first).toMatchObject({ status: "QUEUED", reused: false });
    await drain();

    expect((await fc.getRunStatus(access, first.runId)).status).toBe("DONE");
    const view = await fc.getStoreForecast(access);
    expect(view.run?.id).toBe(first.runId);
    expect(view.stale).toBe(false);
    expect(view.items).toHaveLength(1);
    const item = view.items[0]!;
    expect(item.productId).toBe(a.id);
    expect(item.outcome).toBe("FORECAST");
    expect(item.dailyMean).toBeGreaterThan(7);
    expect(item.dailyMean).toBeLessThan(13);
    expect(["LOW", "MEDIUM", "HIGH"]).toContain(item.confidence);
    // the list payload no longer carries the daily series; the 7-day total is checked on the product detail,
    // which returns the full result: it is the sum of the first 7 daily values (rounded to 3 decimals)
    const detail = await fc.getProductForecast(access, a.id);
    const daily = detail.result?.forecast.daily ?? [];
    const first7 = daily.slice(0, 7).reduce((x, y) => x + y, 0);
    expect(daily.length).toBeGreaterThanOrEqual(7);
    expect(detail.result?.forecast.horizons?.["7"]?.total).toBeCloseTo(first7, 2);
    // the list keeps only the first reason; the full explanation is on the product detail
    expect(item.explanation.reasons.length).toBe(1);
    expect(detail.result?.explanation.reasons.length).toBeGreaterThan(2);

    // frozen: a finished run and its results cannot be edited or deleted
    const db = getDb();
    await expect(db.forecastRun.update({ where: { id: first.runId }, data: { errorCode: "x" } })).rejects.toThrow();
    await expect(db.forecastResult.deleteMany({ where: { runId: first.runId } })).rejects.toThrow();
    await expect(db.forecastResult.updateMany({ where: { runId: first.runId }, data: { risk: "OK" } })).rejects.toThrow();
  });

  it("a second request while one is queued returns that run: no duplicate", async () => {
    const { store, owner } = await setupStore();
    const access = await managerOf(owner, store.id);
    const first = await fc.requestForecastRun(access);
    const second = await fc.requestForecastRun(access);
    expect(second).toMatchObject({ runId: first.runId, reused: true });
    expect(await getDb().forecastRun.count({ where: { storeId: store.id, trigger: "MANUAL" } })).toBe(1);
  });

  it("two simultaneous requests create exactly one run (advisory lock per store)", async () => {
    const { store, owner } = await setupStore();
    const access = await managerOf(owner, store.id);
    const results = await Promise.all([fc.requestForecastRun(access), fc.requestForecastRun(access), fc.requestForecastRun(access)]);
    expect(new Set(results.map((r) => r.runId)).size).toBe(1);
    expect(results.filter((r) => r.reused)).toHaveLength(2);
    expect(await getDb().forecastRun.count({ where: { storeId: store.id, trigger: "MANUAL" } })).toBe(1);
  });

  it("many products in one run: each gets its own row and none is skipped", async () => {
    const { store, owner } = await setupStore(false);
    for (let i = 0; i < 40; i++) await makeProduct(owner, store.id, { sku: `P${i}`, name: `Sản phẩm ${i}` });
    const access = await managerOf(owner, store.id);
    await fc.requestForecastRun(access);
    await drain();
    const view = await fc.getStoreForecast(access);
    expect(view.items).toHaveLength(41); // 40 new products + the counted COCA product from setup
    expect(new Set(view.items.map((i) => i.productId)).size).toBe(41);
    // no sales and no estimate: nothing is invented
    expect(view.items.every((i) => i.outcome === "NEEDS_INPUT" && i.dailyMean === null && i.forecast.daily === null)).toBe(true);
  });

  it("no history and an owner estimate: COLD_START with the estimate, LOW, no interval", async () => {
    const { store, owner } = await setupStore(false);
    const p = await makeProduct(owner, store.id, { sku: "EST", name: "Mì gói", estimatedDailySales: "12" });
    const access = await managerOf(owner, store.id);
    await fc.requestForecastRun(access);
    await drain();
    const item = (await fc.getStoreForecast(access)).items.find((i) => i.productId === p.id)!;
    expect(item).toMatchObject({ outcome: "COLD_START", method: "USER_ESTIMATE", confidence: "LOW", dailyMean: 12 });
    expect(item.forecast.horizons?.["7"]).toEqual({ total: 84, low: null, high: null });
  });

  it("product detail: history keeps missing days as missing, not zero", async () => {
    const { store, owner, a } = await setupStore(false);
    await seedSales(owner, store.id, a.id, 5, () => 6);
    const access = await requireStoreAccess(owner, store.id, "forecast.read");
    const detail = await fc.getProductForecast(access, a.id);
    expect(detail.history.filter((d) => d.status === "RECORDED")).toHaveLength(5);
    expect(detail.history.filter((d) => d.status === "MISSING").length).toBeGreaterThan(100);
    expect(detail.history.filter((d) => d.status === "RECORDED").every((d) => d.qty === 6)).toBe(true);
  });
});

describe("tenant isolation and RBAC", () => {
  it("another store's member cannot read, request, or inspect a run or a product", async () => {
    const A = await setupStore();
    const B = await setupStore(false);
    const runA = await fc.requestForecastRun(await managerOf(A.owner, A.store.id));
    await expectCode(Promise.resolve().then(() => requireStoreAccess(B.owner, A.store.id, "forecast.read")), "NOT_FOUND");
    await expectCode(Promise.resolve().then(() => requireStoreAccess(B.owner, A.store.id, "forecast.run")), "NOT_FOUND");
    const outsider = await requireStoreAccess(B.owner, B.store.id, "forecast.read");
    await expectCode(fc.getRunStatus(outsider, runA.runId), "NOT_FOUND");
    await expectCode(fc.getProductForecast(outsider, A.a.id), "NOT_FOUND");
    expect((await fc.getStoreForecast(outsider)).items.some((i) => i.productId === A.a.id)).toBe(false);
  });

  it("viewer reads but cannot run; staff cannot run; owner can", async () => {
    const { store, owner } = await setupStore(false);
    const viewer = await addMemberDirect(store.id, "VIEWER");
    const staff = await addMemberDirect(store.id, "STAFF");
    await expectCode(Promise.resolve().then(() => requireStoreAccess(viewer, store.id, "forecast.run")), "FORBIDDEN");
    await expectCode(Promise.resolve().then(() => requireStoreAccess(staff, store.id, "forecast.run")), "FORBIDDEN");
    await requireStoreAccess(viewer, store.id, "forecast.read");
    await expect(requireStoreAccess(owner, store.id, "forecast.run")).resolves.toBeTruthy();
  });
});

describe("worker interruptions and failures", () => {
  it("a job left RUNNING by a crashed worker is reclaimed after the stale window and finishes", async () => {
    const { store, owner } = await setupStore();
    const access = await managerOf(owner, store.id);
    const { runId } = await fc.requestForecastRun(access);
    const db = getDb();
    // what a crash leaves behind: job and run RUNNING, lock taken 20 minutes ago
    const old = new Date(Date.now() - 20 * 60_000);
    await db.outboxJob.updateMany({ where: { aggregateId: runId }, data: { status: "RUNNING", attempts: 1, lockedAt: old } });
    await db.forecastRun.update({ where: { id: runId }, data: { status: "RUNNING", startedAt: old } });
    await drain();
    expect((await fc.getRunStatus(access, runId)).status).toBe("DONE");
  });

  it("a failure while writing results rolls everything back: no partial results, run still open", async () => {
    const { store, owner } = await setupStore();
    const access = await managerOf(owner, store.id);
    const db = getDb();
    const { runId } = await fc.requestForecastRun(access);
    await db.forecastRun.update({ where: { id: runId }, data: { status: "RUNNING" } });
    const { inputs, summary, inputsAt } = await loadInputs(db, store.id, today());
    const { results, summary: s } = computeRun(inputs, summary);
    // NaN cannot be stored as a decimal: the whole transaction must fail
    const broken = results.map((r) => ({ ...r, daysOfSupply: Number.NaN }));
    await expect(finishRun(db, { runId, storeId: store.id, results: broken, summary: s, startedMs: Date.now(), inputsAt })).rejects.toThrow();
    expect(await db.forecastResult.count({ where: { runId } })).toBe(0);
    expect((await db.forecastRun.findUniqueOrThrow({ where: { id: runId } })).status).toBe("RUNNING");
  });

  it("when every attempt is used up, the run is marked FAILED instead of hanging", async () => {
    const { store, owner } = await setupStore();
    const access = await managerOf(owner, store.id);
    const db = getDb();
    const { runId } = await fc.requestForecastRun(access);
    // the worker kept crashing: attempts exhausted, job still RUNNING
    await db.outboxJob.updateMany({ where: { aggregateId: runId }, data: { status: "RUNNING", attempts: 3, lockedAt: new Date(Date.now() - 20 * 60_000) } });
    expect(await failExhaustedRuns(db)).toBeGreaterThanOrEqual(1);
    const run = await db.forecastRun.findUniqueOrThrow({ where: { id: runId } });
    expect(run).toMatchObject({ status: "FAILED", errorCode: "ATTEMPTS_EXHAUSTED" });
    expect(await db.outboxJob.findFirst({ where: { aggregateId: runId } })).toMatchObject({ status: "FAILED" });
    // and the manual request is free to queue a new run afterwards
    const again = await fc.requestForecastRun(access);
    expect(again).toMatchObject({ reused: false });
  });
});

describe("automatic runs", () => {
  it("scheduler queues one run per store per day, and nothing while one is active", async () => {
    const { store } = await setupStore();
    const db = getDb();
    const now = new Date();
    const first = await scheduleForecasts(db, now);
    expect(first.scheduled).toBeGreaterThanOrEqual(1);
    expect(await scheduleForecasts(db, now)).toEqual({ scheduled: 0 });
    expect(await db.forecastRun.count({ where: { storeId: store.id, trigger: "SCHEDULED" } })).toBe(1);
  });

  it("new stock data marks the view stale; after the cooldown the scheduler recalculates once", async () => {
    const { store, owner, a } = await setupStore();
    const access = await managerOf(owner, store.id);
    const db = getDb();
    await scheduleForecasts(db, new Date());
    await drain();
    expect((await fc.getStoreForecast(access)).stale).toBe(false);

    await inv.recordMovement(await requireStoreAccess(owner, store.id, "inventory.move"), { productId: a.id, type: "RECEIPT", qty: 5 });
    expect((await fc.getStoreForecast(access)).stale).toBe(true);

    const later = new Date(Date.now() + 11 * 60_000); // past the 10-minute cooldown
    await scheduleForecasts(db, later);
    expect(await db.forecastRun.count({ where: { storeId: store.id, trigger: "DATA_CHANGE" } })).toBe(1);
    expect(await scheduleForecasts(db, later)).toEqual({ scheduled: 0 });
  });
});
