import { createPrismaClient, type Db } from "@stockai/db";
import { safeErrorMessage, logEvent } from "@stockai/shared";
import { getDb } from "./db";
import { getEnv } from "./env";
import { getStorage } from "./services/uploads";

type Check = "ok" | "fail";
export type Readiness = { ready: boolean; checks: { config: Check; database: Check; timezone: Check; storage: Check }; worker: "ok" | "stale" | "none" | "unknown" };

/** A worker writes its heartbeat every 30 s. */
const WORKER_FRESH_MS = 2 * 60 * 1000;
/** The endpoint is public: a storage request is made at most twice a minute per instance, whatever the traffic. */
const STORAGE_CACHE_MS = 30_000;
let storageCheck: { at: number; result: Promise<Check> } | null = null;

const within = <T>(p: Promise<T>, ms: number) =>
  new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("health check timed out")), ms);
    p.then(resolve, reject).finally(() => clearTimeout(t));
  });

function checkStorage(): Promise<Check> {
  if (storageCheck && Date.now() - storageCheck.at < STORAGE_CACHE_MS) return storageCheck.result;
  const result = within(Promise.resolve().then(() => getStorage().ping()), 5_000).then(
    (): Check => "ok",
    (e): Check => {
      logEvent("error", "health.storage", { detail: safeErrorMessage(e) });
      return "fail";
    },
  );
  storageCheck = { at: Date.now(), result };
  return result;
}
export const resetHealthCacheForTests = () => void (storageCheck = null);

async function checkDatabase(db: Db, out: { checks: Readiness["checks"]; worker: Readiness["worker"] }) {
  try {
    const [row] = await within(db.$queryRaw<{ tz: string; age_ms: number | null }[]>`
      SELECT current_setting('TimeZone') AS tz,
             (SELECT extract(epoch FROM now() - max(last_seen_at))::float8 * 1000 FROM worker_heartbeats WHERE stopped_at IS NULL) AS age_ms`, 8_000);
    out.checks.database = "ok";
    out.checks.timezone = row?.tz === "UTC" ? "ok" : "fail";
    out.worker = row?.age_ms == null ? "none" : row.age_ms < WORKER_FRESH_MS ? "ok" : "stale";
  } catch (e) {
    logEvent("error", "health.database", { detail: safeErrorMessage(e) });
  }
}
/** Used only while other settings are missing: getDb() needs a complete configuration. */
let setupDb: Db | null = null;

/**
 * Can this instance serve requests? Config, database (reachable, session in UTC) and file storage decide the status.
 * The worker is reported but does not fail the check: pages, orders and stock keep working while OCR waits.
 */
export async function readiness(): Promise<Readiness> {
  const checks: Readiness["checks"] = { config: "ok", database: "fail", timezone: "fail", storage: "fail" };
  const out = { checks, worker: "unknown" as Readiness["worker"] };
  try {
    getEnv();
  } catch (e) {
    // variable names and rules only; getEnv never puts a value in its message
    logEvent("error", "health.config", { detail: safeErrorMessage(e, 1000) });
    checks.config = "fail";
    // services are set up one at a time: still say whether the database is reachable and migrated
    if (process.env.DATABASE_URL) {
      setupDb ??= createPrismaClient(process.env.DATABASE_URL, { poolMax: 1, applicationName: "stockai-web-setup" });
      await checkDatabase(setupDb, out);
    }
    return { ready: false, ...out };
  }
  const [storage] = await Promise.all([checkStorage(), checkDatabase(getDb(), out)]);
  checks.storage = storage;
  return { ready: Object.values(checks).every((v) => v === "ok"), ...out };
}
