import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createPrismaClient, drainReconcileJobs, scheduleReconcile } from "@stockai/db";
import { defaultProviders, drainJobs, failExhaustedOcr, releaseJobs, sweepUploads, type JobDeps } from "@stockai/documents";
import { drainForecastJobs, scheduleForecasts, SCHEDULE_EVERY_MS } from "@stockai/forecast/job";
import { logEvent, safeErrorMessage } from "@stockai/shared";
import { loadLocalEnv, readConfig, storageFor, type WorkerConfig } from "./config";

/**
 * Background worker (spec §2, ADR-004): drains the PostgreSQL outbox. Its own process, never inside a web request.
 * `--once` drains what is due and exits (CI/tests); otherwise it runs until SIGTERM.
 *
 * OCR, forecasts and the daily stock check run in separate lanes, so a queue of photos does not hold back the others. Any number of workers
 * may run: a job is claimed with FOR UPDATE SKIP LOCKED, and results are written conditionally.
 */
loadLocalEnv(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../.env"));
const once = process.argv.includes("--once");
let cfg: WorkerConfig;
try {
  cfg = readConfig();
} catch (err) {
  logEvent("error", "worker.config", { detail: safeErrorMessage(err, 1000) });
  process.exit(1);
}

const HEARTBEAT_MS = 30_000;
const HOUSEKEEPING_MS = 60_000;
/** longer than the OCR timeout (120 s) plus its database and storage calls: a lane silent for this long is stuck */
const STUCK_MS = 5 * 60_000;

const workerId = `${(process.env.RAILWAY_REPLICA_ID ?? "local").slice(0, 40)}:${randomUUID()}`;
const version = process.env.RAILWAY_GIT_COMMIT_SHA?.slice(0, 40) ?? null;
const startedAt = new Date();
const db = createPrismaClient(cfg.databaseUrl, { applicationName: "stockai-worker" });
const storage = storageFor(cfg);
const active = new Set<string>();
const counts = { done: 0, failed: 0 };
let stopping = false;
let wake: () => void = () => {};
const stopped = new Promise<void>((r) => (wake = r));
let lastDbOk = 0;

const log = (msg: string, meta?: Record<string, unknown>) => logEvent(/error|failed/.test(msg) ? "error" : /deferred|retry|mismatch/.test(msg) ? "warn" : "info", msg, { workerId, ...meta });
const count = (results: string[]) => {
  for (const r of results) {
    if (r === "done" || r === "skipped") counts.done += 1;
    if (r === "failed") counts.failed += 1;
  }
  return results.length;
};

type Lane = { name: string; seenAt: number; step: () => Promise<number> };
const engines: ReturnType<typeof defaultProviders>[] = [];
const lanes: Lane[] = [];
const isStopping = () => stopping;
if (cfg.jobs.ocr) {
  for (let i = 0; i < cfg.ocrConcurrency; i++) {
    const providers = defaultProviders();
    engines.push(providers);
    const deps: JobDeps = { db, storage, providers, active, stopping: isStopping, log };
    lanes.push({ name: `ocr-${i + 1}`, seenAt: Date.now(), step: async () => count(await drainJobs(deps, 1)) });
  }
}
if (cfg.jobs.forecast) {
  lanes.push({ name: "forecast", seenAt: Date.now(), step: async () => count(await drainForecastJobs({ db, active, stopping: isStopping, log }, 1)) });
}
if (cfg.jobs.reconcile) {
  lanes.push({ name: "reconcile", seenAt: Date.now(), step: async () => count(await drainReconcileJobs({ db, active, stopping: isStopping, log }, 1)) });
}

const sleep = (ms: number) => {
  let t: NodeJS.Timeout;
  return Promise.race([new Promise<void>((r) => (t = setTimeout(r, ms))), stopped]).finally(() => clearTimeout(t));
};

/** Idle lanes poll more and more slowly, up to pollMaxMs; errors back off the same way, up to 30 s. */
async function runLane(lane: Lane) {
  let idleMs = cfg.pollMs;
  let errorMs = 1000;
  while (!stopping) {
    lane.seenAt = Date.now();
    try {
      const n = await lane.step();
      lastDbOk = Date.now();
      errorMs = 1000;
      if (n > 0) {
        idleMs = cfg.pollMs;
        continue;
      }
      await sleep(idleMs);
      idleMs = Math.min(idleMs * 2, cfg.pollMaxMs);
    } catch (err) {
      log("worker.loop_error", { lane: lane.name, detail: safeErrorMessage(err), retryInMs: errorMs });
      await sleep(errorMs);
      errorMs = Math.min(errorMs * 2, 30_000);
    }
  }
}

async function schedule() {
  if (cfg.jobs.reconcile) {
    const { scheduled } = await scheduleReconcile(db);
    if (scheduled > 0) log("reconcile.scheduled", { scheduled });
  }
  // FORECAST_SCHEDULER=off: no automatic runs (the reliability and performance harnesses use it so every run there
  // is one they asked for). Manual and settings-triggered runs are unaffected.
  if (!cfg.jobs.forecast || !cfg.schedule) return;
  const { scheduled } = await scheduleForecasts(db);
  if (scheduled > 0) log("forecast.scheduled", { scheduled });
}

async function housekeeping() {
  if (cfg.jobs.ocr) {
    const n = await failExhaustedOcr(db);
    if (n > 0) log("ocr.exhausted_failed", { jobs: n });
  }
  if (cfg.sweep) {
    const r = await sweepUploads(db, storage);
    if (r.swept + r.failed > 0) logEvent(r.failed ? "warn" : "info", "storage.sweep", { workerId, ...r });
  }
  await db.$executeRaw`DELETE FROM rate_limits WHERE reset_at < now() - interval '1 hour'`;
  await db.$executeRaw`DELETE FROM worker_heartbeats WHERE last_seen_at < now() - interval '7 days'`;
}

async function heartbeat(stoppedAt: Date | null = null) {
  const row = { jobs: [cfg.jobs.ocr && "ocr", cfg.jobs.forecast && "forecast", cfg.jobs.reconcile && "reconcile"].filter(Boolean).join(","), version, lastSeenAt: new Date(), jobsDone: counts.done, jobsFailed: counts.failed, stoppedAt };
  await db.workerHeartbeat.upsert({ where: { workerId }, create: { workerId, startedAt, ...row }, update: row });
  lastDbOk = Date.now();
}

/** Runs `fn` now and then every `ms`; a failure is logged and the next turn tries again. */
async function every(ms: number, name: string, fn: () => Promise<void>) {
  while (!stopping) {
    await fn().catch((err) => log("worker.loop_error", { lane: name, detail: safeErrorMessage(err) }));
    await sleep(ms);
  }
}

/**
 * /health: the process is alive and no lane is stuck. It stays 200 during a database or storage outage, because a
 * restart would not help. /ready also needs the database to have answered in the last 90 s. Nothing about data.
 */
const health = cfg.healthPort
  ? createServer((req, res) => {
      const stuck = lanes.filter((l) => Date.now() - l.seenAt > STUCK_MS).map((l) => l.name);
      const dbOk = Date.now() - lastDbOk < 90_000;
      const ok = req.url === "/health" ? stuck.length === 0 : req.url === "/ready" ? stuck.length === 0 && dbOk && !stopping : null;
      res.writeHead(ok === null ? 404 : ok ? 200 : 503, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(ok === null ? "{}" : JSON.stringify({ ok, stuck, database: dbOk ? "ok" : "fail", stopping }));
    }).listen(cfg.healthPort, cfg.healthHost)
  : null;

async function closeAll() {
  health?.close();
  for (const providers of engines) for (const p of providers) await (p as { close?: () => Promise<void> }).close?.().catch(() => undefined);
  await db.$disconnect().catch(() => undefined);
}

/**
 * SIGTERM (every deploy on Railway): take no new jobs, let running ones finish for graceMs, then hand back the rest
 * so another worker starts them at once. A second signal exits immediately; the stale window then recovers the job.
 */
let running: Promise<unknown> = Promise.resolve();
async function shutdown(signal: string) {
  if (stopping) process.exit(1);
  stopping = true;
  wake();
  log("worker.stopping", { signal, active: active.size });
  let t: NodeJS.Timeout;
  const finished = await Promise.race([running.then(() => true), new Promise<boolean>((r) => (t = setTimeout(() => r(false), cfg.graceMs)))]).finally(() => clearTimeout(t));
  let released = 0;
  if (!finished && active.size > 0) released = await releaseJobs(db, active).catch(() => 0);
  await heartbeat(new Date()).catch(() => undefined);
  log("worker.stopped", { finished, released, ...counts });
  // an engine that is still working may not close; the process ends either way
  await Promise.race([closeAll(), new Promise((r) => setTimeout(r, 3000))]);
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

log("worker.start", { mode: once ? "once" : "poll", storage: storage.driver, lanes: lanes.map((l) => l.name), version });

if (once) {
  await schedule();
  await housekeeping();
  let jobs = 0;
  for (const lane of lanes) {
    for (let i = 0, n = 1; n > 0 && i < 50 && !stopping; i++) jobs += n = await lane.step();
  }
  log("worker.drained", { jobs });
  await closeAll();
} else {
  running = Promise.all([
    ...lanes.map(runLane),
    every(HEARTBEAT_MS, "heartbeat", () => heartbeat()),
    every(SCHEDULE_EVERY_MS, "schedule", schedule),
    every(HOUSEKEEPING_MS, "housekeeping", housekeeping),
  ]);
}
