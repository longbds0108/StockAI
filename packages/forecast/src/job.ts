import { computeStoreRun, enqueueRun, finishRun, FORECAST_JOB, latestDoneRun, markRunFailed, markRunStarted, activeRun, isStale, RunNotRunningError } from "./db";
import type { Db } from "@stockai/db";
import { Prisma } from "@stockai/db";
import { localToday, type YMD } from "./dates";

/**
 * Forecast jobs run in the same outbox as OCR. The claim is the same pattern as documents: FOR UPDATE SKIP LOCKED,
 * stale RUNNING jobs are reclaimed after 10 minutes, and a failing run is retried with backoff before it is FAILED.
 */
const DEFAULT_STALE_MS = 10 * 60_000;
/**
 * A RUNNING claim older than this is taken over by another worker. Default 10 minutes. Override with
 * FORECAST_JOB_STALE_MS (minimum 1000 ms), used by the reliability tests to force a takeover quickly.
 */
export function staleMs(): number {
  const v = Number(process.env.FORECAST_JOB_STALE_MS);
  return Number.isFinite(v) && v >= 1000 ? v : DEFAULT_STALE_MS;
}
const BACKOFF_MS = [15_000, 60_000, 300_000];
const SCHEDULE_EVERY_MS = 60_000;
const CHANGE_COOLDOWN_MS = 10 * 60_000;

type Claimed = { id: string; store_id: string | null; aggregate_id: string; attempts: number; max_attempts: number };

export async function claimForecastJob(db: Db): Promise<Claimed | null> {
  const STALE_MS = staleMs();
  const rows = await db.$queryRaw<Claimed[]>`
    UPDATE outbox_jobs SET status = 'RUNNING', attempts = attempts + 1, locked_at = now(), updated_at = now()
     WHERE id = (
       SELECT id FROM outbox_jobs
        WHERE type = ${FORECAST_JOB}
          AND attempts < max_attempts
          AND ((status = 'PENDING' AND due_at <= now())
               OR (status = 'RUNNING' AND locked_at < now() - (${STALE_MS} * interval '1 millisecond')))
        ORDER BY due_at
        FOR UPDATE SKIP LOCKED
        LIMIT 1)
    RETURNING id, store_id, aggregate_id, attempts, max_attempts`;
  return rows[0] ?? null;
}

export type ForecastJobDeps = {
  db: Db;
  log?: (msg: string, meta?: Record<string, unknown>) => void;
  /** ids of jobs this process is running now; handed back on shutdown */
  active?: Set<string>;
  /** checked between jobs: true stops claiming new ones */
  stopping?: () => boolean;
  /** test hook: runs after the inputs were read and computed, before the result is published */
  afterCompute?: () => Promise<void>;
};

export async function runOneForecastJob(deps: ForecastJobDeps): Promise<"idle" | "done" | "retry" | "failed" | "skipped"> {
  const job = await claimForecastJob(deps.db);
  if (!job) return "idle";
  deps.active?.add(job.id);
  try {
    return await runClaimed(deps, job);
  } finally {
    deps.active?.delete(job.id);
  }
}

async function runClaimed(deps: ForecastJobDeps, job: Claimed): Promise<"done" | "retry" | "failed" | "skipped"> {
  const { db } = deps;
  const run = await db.forecastRun.findUnique({ where: { id: job.aggregate_id } });
  const finishJob = (status: "DONE" | "FAILED", lastError: string | null = null) =>
    db.outboxJob.update({ where: { id: job.id }, data: { status, lockedAt: null, lastError } });

  if (!run || run.status === "DONE" || run.status === "FAILED") {
    await finishJob("DONE");
    return "skipped";
  }
  const started = Date.now();
  try {
    if (!(await markRunStarted(db, run.id, run.storeId))) {
      await finishJob("DONE");
      return "skipped";
    }
    const asOf = run.asOf.toISOString().slice(0, 10) as YMD;
    const { results, summary, inputRevision, inputsAt } = await computeStoreRun(db, run.storeId, asOf);
    await deps.afterCompute?.();
    try {
      const outcome = await finishRun(db, { runId: run.id, storeId: run.storeId, results, summary, startedMs: started, inputRevision, inputsAt });
      if (outcome === "superseded") {
        // the store changed while this run computed: nothing was published, and a new run was queued
        await finishJob("DONE");
        deps.log?.("forecast.superseded", { runId: run.id, inputRevision });
        return "skipped";
      }
    } catch (err) {
      // another worker already finished this run (our claim went stale and was taken over). Nothing was written,
      // so there is nothing to retry: the job is done.
      if (err instanceof RunNotRunningError) {
        await finishJob("DONE");
        deps.log?.("forecast.superseded", { runId: run.id });
        return "skipped";
      }
      throw err;
    }
    await finishJob("DONE");
    deps.log?.("forecast.done", { runId: run.id, products: results.length, ms: Date.now() - started });
    return "done";
  } catch (err) {
    const code = "COMPUTE_FAILED";
    const detail = String((err as Error)?.message ?? err).slice(0, 200);
    if (job.attempts < job.max_attempts) {
      await db.outboxJob.update({
        where: { id: job.id },
        data: { status: "PENDING", lockedAt: null, lastError: code, dueAt: new Date(Date.now() + BACKOFF_MS[Math.min(job.attempts - 1, BACKOFF_MS.length - 1)]!) },
      });
      deps.log?.("forecast.retry", { runId: run.id, attempt: job.attempts, detail });
      return "retry";
    }
    await markRunFailed(db, run.id, run.storeId, code);
    await finishJob("FAILED", code);
    deps.log?.("forecast.failed", { runId: run.id, detail });
    return "failed";
  }
}

export async function drainForecastJobs(deps: ForecastJobDeps, max = 20) {
  const results: string[] = [];
  for (let i = 0; i < max && !deps.stopping?.(); i++) {
    const r = await runOneForecastJob(deps);
    if (r === "idle") break;
    results.push(r);
  }
  return results;
}

/**
 * Automatic runs, at most one active run per store:
 *  - once per store-day (SCHEDULED), so forecasts move with the calendar;
 *  - when sales, counts or stock changed since the last finished run (DATA_CHANGE), at most every 10 minutes.
 * Dedupe keys make a repeated tick a no-op.
 */
/**
 * A job whose attempts are used up can never be claimed again (e.g. the worker kept crashing mid-run).
 * Without this sweep its run would stay QUEUED or RUNNING forever. Mark both FAILED.
 */
export async function failExhaustedRuns(db: Db): Promise<number> {
  const STALE_MS = staleMs();
  // a RUNNING job is exhausted only when its claim is stale: a live worker on its last attempt is left alone
  const rows = await db.$queryRaw<{ id: string; aggregate_id: string; store_id: string }[]>`
    SELECT id, aggregate_id, store_id FROM outbox_jobs
     WHERE type = ${FORECAST_JOB} AND attempts >= max_attempts AND store_id IS NOT NULL
       AND (status = 'PENDING' OR (status = 'RUNNING' AND locked_at < now() - (${STALE_MS} * interval '1 millisecond')))`;
  for (const r of rows) {
    await markRunFailed(db, r.aggregate_id, r.store_id, "ATTEMPTS_EXHAUSTED");
    await db.outboxJob.update({ where: { id: r.id }, data: { status: "FAILED", lockedAt: null, lastError: "ATTEMPTS_EXHAUSTED" } });
  }
  return rows.length;
}

export async function scheduleForecasts(db: Db, now = new Date()): Promise<{ scheduled: number }> {
  await failExhaustedRuns(db);
  const stores = await db.store.findMany({ select: { id: true, timezone: true } });
  let scheduled = 0;
  for (const store of stores) {
    if (await activeRun(db, store.id)) continue;
    const asOf = localToday(store.timezone, now);
    const last = await latestDoneRun(db, store.id);
    const ranToday = last && last.asOf.toISOString().slice(0, 10) === asOf && last.trigger === "SCHEDULED";

    let trigger: "SCHEDULED" | "DATA_CHANGE" | null = null;
    let dedupeKey = "";
    if (!ranToday) {
      trigger = "SCHEDULED";
      dedupeKey = `forecast:daily:${store.id}:${asOf}`;
    } else if (await isStale(db, store.id)) {
      const last10 = last?.completedAt ? now.getTime() - last.completedAt.getTime() : Infinity;
      if (last10 >= CHANGE_COOLDOWN_MS) {
        trigger = "DATA_CHANGE";
        dedupeKey = `forecast:change:${store.id}:${Math.floor(now.getTime() / CHANGE_COOLDOWN_MS)}`;
      }
    }
    if (!trigger) continue;
    try {
      await db.$transaction((tx) => enqueueRun(tx, { storeId: store.id, asOf, trigger: trigger!, requestedBy: null, dedupeKey }));
      scheduled += 1;
    } catch (err) {
      // the dedupe key already exists: this slot was scheduled by an earlier tick
      if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")) throw err;
    }
  }
  return { scheduled };
}

export { SCHEDULE_EVERY_MS };
