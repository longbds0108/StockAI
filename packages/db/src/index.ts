import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client";

export { Prisma, PrismaClient } from "./generated/prisma/client";
export type * from "./generated/prisma/client";
export { ActorType, IdempotencyStatus, Role, StoreCategory, StoreMode } from "./generated/prisma/enums";

export * from "./reconcile";
export { describeUrl, isPooledUrl, migrationUrl, type DbEnv } from "./urls";

export type Db = PrismaClient;

export type DbClientOptions = {
  /** connections per process (default 10, or DATABASE_POOL_MAX) */
  poolMax?: number;
  /** shown in pg_stat_activity and in the Neon console */
  applicationName?: string;
};

export function createPrismaClient(connectionString: string, opts: DbClientOptions = {}): PrismaClient {
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  const envMax = Number(process.env.DATABASE_POOL_MAX);
  const max = opts.poolMax ?? (Number.isInteger(envMax) && envMax >= 1 && envMax <= 100 ? envMax : 10);
  // Pin the session to UTC. The pg adapter sends and reads timestamptz values without an offset,
  // so on a server whose TimeZone is not UTC (e.g. Asia/Ho_Chi_Minh locally) app-written times were
  // stored 7 h early and DB-side now() values read back 7 h late.
  // TimeZone is one of the few startup parameters a transaction-mode PgBouncer (Neon's pooler) accepts and restores
  // per client; anything else in `options` would be refused there (ADR-004). Do not add settings to this string.
  return new PrismaClient({
    adapter: new PrismaPg({
      connectionString,
      options: "-c TimeZone=UTC",
      max,
      // fail with an error instead of hanging when the database is unreachable or the pool is exhausted
      connectionTimeoutMillis: 10_000,
      keepAlive: true,
      ...(opts.applicationName ? { application_name: opts.applicationName } : {}),
    }),
  });
}

/** Prisma and driver errors that mean "the database cannot be reached right now", not a bug or bad input. */
export function isDatabaseUnavailable(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const e = err as { code?: unknown; message?: unknown; cause?: unknown; name?: unknown };
  // P1001/P1002 unreachable or timed out, P1008 operation timeout, P1017 connection closed, P2024 pool timeout
  if (typeof e.code === "string" && /^(P1001|P1002|P1008|P1017|P2024|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EPIPE|ENOTFOUND|EAI_AGAIN|57P01|57P02|57P03|08\w{3})$/.test(e.code)) return true;
  const msg = typeof e.message === "string" ? e.message : "";
  if (/Connection terminated|connection timeout|timeout exceeded when trying to connect|Can't reach database server|Server has closed the connection|ECONNREFUSED|ECONNRESET/i.test(msg)) return true;
  return e.cause !== undefined && e.cause !== err ? isDatabaseUnavailable(e.cause) : false;
}

/**
 * Postgres unique-violation helper (Prisma P2002). With the pg driver adapter the
 * violated constraint arrives as meta.driverAdapterError.cause.constraint.index
 * (e.g. "products_store_id_sku_key"); older engines used meta.target.
 */
export function isUniqueViolation(err: unknown, field?: string): boolean {
  if (typeof err !== "object" || err === null) return false;
  const e = err as {
    code?: string;
    meta?: { target?: unknown; driverAdapterError?: { cause?: { constraint?: { index?: string; fields?: string[] } } } };
  };
  if (e.code !== "P2002") return false;
  if (!field) return true;
  const c = e.meta?.driverAdapterError?.cause?.constraint;
  const names = [c?.index, ...(c?.fields ?? []), ...(Array.isArray(e.meta?.target) ? e.meta.target : [e.meta?.target])]
    .filter((v): v is string => typeof v === "string");
  return names.some((n) => n === field || n.split("_").includes(field));
}
