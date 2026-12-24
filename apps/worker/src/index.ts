import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { createPrismaClient } from "@stockai/db";
import { createStorage, defaultProviders, drainJobs, type JobDeps } from "@stockai/documents";
import { drainForecastJobs, scheduleForecasts, SCHEDULE_EVERY_MS } from "@stockai/forecast/job";

/**
 * Background worker (spec §2): drains the outbox. Runs as its own Node process, never inside a
 * web request. `--once` drains what is due and exits (CI/tests); otherwise it polls.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../.env"), quiet: true });

const once = process.argv.includes("--once");
const POLL_MS = Number(process.env.WORKER_POLL_MS ?? 2000);
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("[worker] DATABASE_URL is not set");
  process.exit(1);
}

const providers = defaultProviders();
const deps: JobDeps = {
  db: createPrismaClient(url),
  storage: createStorage(),
  providers,
  // structured, no document content or secrets in logs
  log: (msg, meta) => console.log(JSON.stringify({ at: new Date().toISOString(), msg, ...meta })),
};

let stopping = false;
async function shutdown() {
  stopping = true;
  health?.close();
  for (const p of providers) await (p as { close?: () => Promise<void> }).close?.();
  await deps.db.$disconnect();
}
process.on("SIGINT", () => void shutdown().then(() => process.exit(0)));
process.on("SIGTERM", () => void shutdown().then(() => process.exit(0)));

// optional liveness endpoint (process managers, the E2E harness); reports nothing about data
const healthPort = Number(process.env.WORKER_HEALTH_PORT || 0);
const health = healthPort
  ? createServer((req, res) => {
      res.writeHead(req.url === "/health" ? 200 : 404, { "content-type": "application/json" });
      res.end(req.url === "/health" ? '{"ok":true}' : "{}");
    }).listen(healthPort, "127.0.0.1")
  : null;

console.log(JSON.stringify({ msg: "worker.start", mode: once ? "once" : "poll", storage: deps.storage.driver }));
// OCR jobs and forecast jobs share one outbox table and one poll loop
let lastSchedule = 0;
async function tick(): Promise<number> {
  // FORECAST_SCHEDULER=off: no automatic runs (used by the reliability and performance harnesses so every run
  // there is one they asked for). Manual and settings-triggered runs are unaffected.
  if (process.env.FORECAST_SCHEDULER !== "off" && Date.now() - lastSchedule >= SCHEDULE_EVERY_MS) {
    lastSchedule = Date.now();
    const { scheduled } = await scheduleForecasts(deps.db);
    if (scheduled > 0) deps.log?.("forecast.scheduled", { scheduled });
  }
  const ocr = await drainJobs(deps, 10);
  const forecast = await drainForecastJobs({ db: deps.db, log: deps.log }, 5);
  return ocr.length + forecast.length;
}

if (once) {
  lastSchedule = 0;
  const done = await tick();
  console.log(JSON.stringify({ msg: "worker.drained", jobs: done }));
  await shutdown();
} else {
  while (!stopping) {
    try {
      const jobs = await tick();
      if (jobs === 0) await new Promise((r) => setTimeout(r, POLL_MS));
    } catch (err) {
      console.error(JSON.stringify({ msg: "worker.loop_error", error: String((err as Error)?.message ?? err).slice(0, 300) }));
      await new Promise((r) => setTimeout(r, POLL_MS * 5));
    }
  }
}
