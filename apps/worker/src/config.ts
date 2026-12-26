import { readFileSync } from "node:fs";
import { parse } from "dotenv";
import { createStorage, STORAGE_ENV_NAMES, storageConfigProblems, type StorageEnv } from "@stockai/documents";

/**
 * Worker configuration (ADR-004). The worker reads documents and writes drafts and forecasts. It never signs, pays,
 * sends email or serves pages, so it must not hold those credentials: a bug in a PDF or image parser would then have
 * nothing more to give away.
 */
export const FORBIDDEN_SECRETS = [
  "CIRCLE_API_KEY",
  "CIRCLE_ENTITY_SECRET",
  "AUTH_SECRET",
  "GOOGLE_CLIENT_SECRET",
  "RESEND_API_KEY",
  "GMAIL_APP_PASSWORD",
  "LLM_API_KEY",
  "DIRECT_URL", // the migration role's connection: it can change the schema
] as const;

const ALLOWED = [
  "APP_ENV",
  "DATABASE_URL",
  "DATABASE_POOL_MAX",
  ...STORAGE_ENV_NAMES,
  "STORAGE_SWEEP",
  "FORECAST_SCHEDULER",
  "FORECAST_JOB_STALE_MS",
  "OCR_JOB_STALE_MS",
  "RECONCILE_JOB_STALE_MS",
  "WORKER_JOBS",
  "WORKER_CONCURRENCY",
  "WORKER_POLL_MS",
  "WORKER_POLL_MAX_MS",
  "WORKER_HEALTH_PORT",
  "WORKER_SHUTDOWN_GRACE_MS",
] as const;

/** Local development shares one .env with the web app. Only the worker's own settings are taken from it. */
export function loadLocalEnv(file: string, env: NodeJS.ProcessEnv = process.env) {
  let values: Record<string, string>;
  try {
    values = parse(readFileSync(file));
  } catch {
    return; // no .env: a container gets its settings from the platform
  }
  for (const k of ALLOWED) if (values[k] !== undefined && env[k] === undefined) env[k] = values[k];
}

export type WorkerConfig = {
  databaseUrl: string;
  storage: StorageEnv;
  jobs: { ocr: boolean; forecast: boolean; reconcile: boolean };
  /** OCR jobs at the same time; each one has its own Tesseract engine (see docs/evidence/M3.1.md for its memory) */
  ocrConcurrency: number;
  pollMs: number;
  pollMaxMs: number;
  healthPort: number;
  healthHost: string;
  graceMs: number;
  sweep: boolean;
  schedule: boolean;
  hosted: boolean;
};

const int = (raw: string | undefined, fallback: number, min: number, max: number) => {
  const n = Number(raw);
  return raw && Number.isInteger(n) ? Math.min(Math.max(n, min), max) : fallback;
};

/** Throws with setting names only, never values. */
export function readConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const hosted = Boolean(env.RAILWAY_ENVIRONMENT_ID || env.RAILWAY_ENVIRONMENT_NAME) || (Boolean(env.APP_ENV) && env.APP_ENV !== "local");
  const problems = [...storageConfigProblems(env as StorageEnv)];
  if (!env.DATABASE_URL) problems.push("DATABASE_URL is required");
  if (hosted) {
    const extra = FORBIDDEN_SECRETS.filter((k) => env[k]);
    if (extra.length > 0) problems.push(`remove from this service: ${extra.join(", ")} (the worker must not hold them)`);
    if (env.STORAGE_DRIVER !== "r2") problems.push("STORAGE_DRIVER must be r2 on a hosted worker (it does not share a disk with the web app)");
  }
  const names = (env.WORKER_JOBS || "ocr,forecast,reconcile").split(",").map((s) => s.trim());
  const jobs = { ocr: names.includes("ocr"), forecast: names.includes("forecast"), reconcile: names.includes("reconcile") };
  if (names.some((n) => !(n in jobs))) problems.push("WORKER_JOBS may contain ocr, forecast and reconcile only");
  if (problems.length > 0) throw new Error(`Invalid worker configuration: ${problems.join("; ")}`);

  const pollMs = int(env.WORKER_POLL_MS, 2000, 50, 60_000);
  return {
    databaseUrl: env.DATABASE_URL!,
    storage: Object.fromEntries(STORAGE_ENV_NAMES.map((k) => [k, env[k]])) as StorageEnv,
    jobs,
    ocrConcurrency: int(env.WORKER_CONCURRENCY, 1, 1, 4),
    pollMs,
    pollMaxMs: Math.max(pollMs, int(env.WORKER_POLL_MAX_MS, 5000, 50, 300_000)),
    // Railway sets PORT and probes it from outside the container; elsewhere the port is for this machine only
    healthPort: int(env.WORKER_HEALTH_PORT || env.PORT, 0, 0, 65_535),
    healthHost: hosted ? "::" : "127.0.0.1",
    graceMs: int(env.WORKER_SHUTDOWN_GRACE_MS, 20_000, 0, 600_000),
    sweep: env.STORAGE_SWEEP !== "off",
    schedule: env.FORECAST_SCHEDULER !== "off",
    hosted,
  };
}

export const storageFor = (c: WorkerConfig) => createStorage(c.storage);
