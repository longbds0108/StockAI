/**
 * M2 worker reliability, with real processes against a real test database.
 *
 *   pnpm --filter @stockai/worker reliability            print
 *   pnpm --filter @stockai/worker reliability -- --write   also write docs/evidence/M2-reliability.json
 *
 * Scenarios:
 *   S1  two workers on one database; three runs; every product written exactly once; no job retried.
 *   S2  a worker killed with SIGKILL while it is computing; a second worker takes the job over after the claim
 *       goes stale; the job is processed again and the result is complete, with no duplicate rows.
 *   S3  sales change while a run is computing; the run's own staleness is consistent with the timestamps,
 *       and the next run includes the change.
 *   S4  five simultaneous requests for one store produce one queued run.
 * Retry without duplicates, superseded runs, and tenant isolation in jobs are covered by the integration tests in
 * apps/web/test/forecast-hardening.test.ts (they need the web test setup and are run by `pnpm test`).
 */
import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Db } from "@stockai/db";
import { isStale, queueOrReuseRun } from "@stockai/forecast/db";
import { localToday } from "@stockai/forecast";
import { machineInfo, openDb, postgresVersion, queueRun, registerCleanup, resetTestDatabase, seedStore, sleep, TZ, waitFor, WorkerProcess, ROOT } from "./lib";

/** The same path the web app takes for a manual request: advisory lock, then queue or reuse. */
async function requestOnce(db: Db, storeId: string) {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${storeId}))`;
    return queueOrReuseRun(tx, { storeId, asOf: localToday(TZ), trigger: "MANUAL", requestedBy: null, dedupeKey: `s4:${randomUUID()}` });
  });
}

const DB_NAME = "stockai_reliability_test";
const STALE_MS = 5000;
const results: Record<string, unknown> = {};
const checks: { name: string; pass: boolean; detail?: string }[] = [];
const check = (name: string, pass: boolean, detail?: string) => {
  checks.push({ name, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};

async function main() {
  const url = resetTestDatabase(DB_NAME);
  const db = openDb(url);
  const workers: WorkerProcess[] = [];
  registerCleanup(workers);
  results.machine = machineInfo();
  results.database = { name: DB_NAME, server: await postgresVersion(db) };
  results.staleMsForKillScenario = STALE_MS;

  // ---------- S1: two workers, three runs ----------
  {
    const stores = [];
    for (let s = 0; s < 3; s++) stores.push(await seedStore(db, `S1 store ${s + 1}`, 300, 30));
    const runIds: string[] = [];
    for (const s of stores) runIds.push(await queueRun(db, s.storeId));
    const w1 = new WorkerProcess("w1", { DATABASE_URL: url }).start();
    const w2 = new WorkerProcess("w2", { DATABASE_URL: url }).start();
    workers.push(w1, w2);
    await waitFor(async () => (await db.forecastRun.count({ where: { id: { in: runIds }, status: "DONE" } })) === runIds.length, 180_000, 200, "three runs DONE");
    const rows = await db.forecastResult.groupBy({ by: ["runId"], where: { runId: { in: runIds } }, _count: { _all: true } });
    const distinct = await db.forecastResult.groupBy({ by: ["runId", "productId"], where: { runId: { in: runIds } }, _count: { _all: true } });
    const perRun = runIds.map((id) => ({ runId: id, rows: rows.find((r) => r.runId === id)?._count._all ?? 0 }));
    check("S1 every run finished DONE", true);
    check("S1 each run has exactly one result per product (300)", perRun.every((r) => r.rows === 300) && distinct.length === 900 && distinct.every((g) => g._count._all === 1), JSON.stringify(perRun.map((r) => r.rows)));
    const jobs = await db.outboxJob.findMany({ where: { aggregateId: { in: runIds } }, select: { aggregateId: true, attempts: true, status: true } });
    check("S1 each job claimed exactly once (no retry, no double claim)", jobs.length === 3 && jobs.every((j) => j.attempts === 1 && j.status === "DONE"));
    const doneLines = [...w1.lines, ...w2.lines].filter((l) => l.msg === "forecast.done");
    const perRunLogs = runIds.map((id) => doneLines.filter((l) => l.runId === id).length);
    check("S1 each run computed by exactly one worker", perRunLogs.every((n) => n === 1), `per run: ${perRunLogs.join(",")}`);
    const attribution = runIds.map((id) => [...new Set(doneLines.filter((l) => l.runId === id).map((l) => l.worker))].join(""));
    results.s1 = {
      stores: 3,
      productsPerStore: 300,
      runs: runIds.length,
      workersStarted: 2,
      computedBy: attribution,
      resultRowsPerRun: perRun.map((r) => r.rows),
      tenantCheck: "every result row carries its run's store id (see integration tests for cross-store refusal)",
    };
    // tenant: every row of each run carries that run's store
    const mismatched = await db.$queryRaw<{ n: bigint }[]>`
      SELECT count(*)::bigint AS n FROM forecast_results r JOIN forecast_runs f ON f.id = r.run_id WHERE r.run_id = ANY(${runIds}::uuid[]) AND r.store_id <> f.store_id`;
    check("S1 no result row belongs to another store than its run", Number(mismatched[0]!.n) === 0);
    await w1.stop();
    await w2.stop();
  }

  // ---------- S2: kill -9 while computing, takeover ----------
  {
    const store = await seedStore(db, "S2 store (kill -9)", 3000, 30);
    const runId = await queueRun(db, store.storeId);
    const w1 = new WorkerProcess("w1-killed", { DATABASE_URL: url, FORECAST_JOB_STALE_MS: String(STALE_MS) }).start();
    workers.push(w1);
    const killedWorker = w1;
    await waitFor(async () => (await db.forecastRun.findUnique({ where: { id: runId }, select: { status: true } }))?.status === "RUNNING", 60_000, 20, "run RUNNING");
    const killedAt = Date.now();
    w1.kill9();
    await sleep(300);
    const afterKill = await db.forecastRun.findUniqueOrThrow({ where: { id: runId }, select: { status: true } });
    const jobAfterKill = await db.outboxJob.findFirstOrThrow({ where: { aggregateId: runId }, select: { status: true, attempts: true, lockedAt: true } });
    const rowsAfterKill = await db.forecastResult.count({ where: { runId } });
    check("S2 after kill -9 the run is still RUNNING and nothing was written", afterKill.status === "RUNNING" && rowsAfterKill === 0, `rows=${rowsAfterKill}`);
    check("S2 the job is still claimed by the dead worker (RUNNING, attempt 1)", jobAfterKill.status === "RUNNING" && jobAfterKill.attempts === 1);

    const w2 = new WorkerProcess("w2-takeover", { DATABASE_URL: url, FORECAST_JOB_STALE_MS: String(STALE_MS) }).start();
    workers.push(w2);
    await waitFor(async () => (await db.forecastRun.findUnique({ where: { id: runId }, select: { status: true } }))?.status === "DONE", 120_000, 200, "takeover run DONE");
    const recoveredMs = Date.now() - killedAt;
    const jobDone = await db.outboxJob.findFirstOrThrow({ where: { aggregateId: runId }, select: { status: true, attempts: true } });
    const rows = await db.forecastResult.findMany({ where: { runId }, select: { productId: true } });
    const distinct = new Set(rows.map((r) => r.productId)).size;
    check("S2 the second worker took over the stale job and finished the run", w2.doneFor(runId).length === 1);
    check("S2 the job was processed again (attempt 2, DONE)", jobDone.status === "DONE" && jobDone.attempts === 2, `attempts=${jobDone.attempts}`);
    check("S2 result is complete: 3000 rows, one per product, no duplicates", rows.length === 3000 && distinct === 3000, `rows=${rows.length} distinct=${distinct}`);
    check("S2 the killed worker never logged completion", killedWorker.doneFor(runId).length === 0);
    check("S2 takeover waited for the stale window", recoveredMs >= STALE_MS - 500, `${recoveredMs} ms after kill`);
    results.s2 = { products: 3000, staleMsConfigured: STALE_MS, killToDoneMs: recoveredMs, attemptsAfterTakeover: jobDone.attempts, rowsAfterTakeover: rows.length };
    await w2.stop();
  }

  // ---------- S3: sales change while a run computes ----------
  {
    const store = await seedStore(db, "S3 store (data change)", 300, 30);
    const p0 = await db.product.findFirstOrThrow({ where: { storeId: store.storeId }, orderBy: { sku: "asc" }, select: { id: true } });
    const r1 = await queueRun(db, store.storeId);
    const w = new WorkerProcess("w3", { DATABASE_URL: url }).start();
    workers.push(w);
    await waitFor(async () => (await db.forecastRun.findUnique({ where: { id: r1 }, select: { status: true } }))?.status !== "QUEUED", 60_000, 10, "run r1 started");
    // the change: a correction for the last 14 days, snapshot version 2, qty 100
    const salesBefore = await db.dailySale.count({ where: { storeId: store.storeId } });
    await db.$executeRaw`
      INSERT INTO daily_sales (id, store_id, product_id, date, qty, source, stockout_flag, missing_flag, provenance, snapshot_version)
      SELECT gen_random_uuid(), ${store.storeId}::uuid, ${p0.id}::uuid, (CURRENT_DATE - g.d)::date, 100, 'MANUAL', false, false, 'synthetic-correction', 2
        FROM generate_series(1, 14) AS g(d)`;
    // r1 ends DONE (it read the change) or SUPERSEDED (the change moved the revision before it published)
    await waitFor(async () => ["DONE", "SUPERSEDED"].includes((await db.forecastRun.findUnique({ where: { id: r1 }, select: { status: true } }))?.status ?? ""), 120_000, 200, "r1 finished");
    const run1 = await db.forecastRun.findUniqueOrThrow({ where: { id: r1 }, select: { status: true, dataSummary: true } });
    const includedInR1 = run1.status === "DONE" && (run1.dataSummary as { salesRows: number }).salesRows === salesBefore + 14;
    const staleNow = await isStale(db, store.storeId);
    // a DONE run never misses a committed change: it is either published with the change, or superseded
    check("S3 a finished run that misses the change is never DONE", !(run1.status === "DONE" && !includedInR1), `status=${run1.status} includedInR1=${includedInR1}`);
    check("S3 staleness agrees with the revision (stale iff the run did not read the change)", staleNow === !includedInR1, `includedInR1=${includedInR1} stale=${staleNow}`);
    const r2 = await queueRun(db, store.storeId);
    await waitFor(async () => (await db.forecastRun.findUnique({ where: { id: r2 }, select: { status: true } }))?.status === "DONE", 120_000, 200, "r2 DONE");
    const mean = async (runId: string) => {
      const r = await db.forecastResult.findFirstOrThrow({ where: { runId, productId: p0.id }, select: { dailyMean: true } });
      return Number(r.dailyMean?.toString() ?? 0);
    };
    // a superseded first run publishes no result; a DONE first run has one
    const m1 = run1.status === "DONE" ? await mean(r1) : null;
    const m2 = await mean(r2);
    check("S3 the next run includes the change", m2 > 30, `first run ${run1.status}${m1 === null ? "" : `, mean=${m1.toFixed(2)}`}, next run mean=${m2.toFixed(2)}`);
    check("S3 after the next run the store is no longer stale", (await isStale(db, store.storeId)) === false);
    results.s3 = {
      firstRunStatus: run1.status,
      firstRunIncludedChange: includedInR1,
      staleAfterFirstRun: staleNow,
      dailyMeanFirstRun: m1 === null ? null : Number(m1.toFixed(3)),
      dailyMeanNextRun: Number(m2.toFixed(3)),
    };
    await w.stop();
  }

  // ---------- S4: simultaneous requests coalesce into one queued run ----------
  {
    const store = await seedStore(db, "S4 store (concurrent requests)", 50, 30);
    const outcomes = await Promise.all(Array.from({ length: 5 }, () => requestOnce(db, store.storeId)));
    const queued = await db.forecastRun.count({ where: { storeId: store.storeId, status: "QUEUED" } });
    const created = outcomes.filter((o) => !o.reused).length;
    check("S4 five simultaneous requests leave exactly one queued run", queued === 1, `queued=${queued}`);
    check("S4 exactly one request created the run; four reused it", created === 1 && outcomes.length - created === 4, `created=${created}`);
    results.s4 = { requests: 5, queuedRunsAfter: queued, createdByRequests: created };
  }

  await db.$disconnect();
  const failed = checks.filter((c) => !c.pass);
  results.checks = checks;
  results.summary = { total: checks.length, passed: checks.length - failed.length, failed: failed.length };
  results.generatedAt = new Date().toISOString();
  results.localToday = localToday("Asia/Ho_Chi_Minh");
  console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`);
  if (process.argv.includes("--write")) {
    const out = path.resolve(ROOT, "docs/evidence/M2-reliability.json");
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify(results, null, 2) + "\n");
    console.log(`wrote ${out}`);
  }
  for (const w of workers) await w.stop().catch(() => undefined);
  if (failed.length) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
