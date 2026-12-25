/**
 * Shared helpers for the M2 reliability and performance harnesses. Everything here runs against a TEST database
 * (name must contain "test") and creates only SYNTHETIC data.
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createPrismaClient, type Db } from "@stockai/db";
import { enqueueRun } from "@stockai/forecast/db";
import { localToday, type YMD } from "@stockai/forecast";

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const WORKER_DIR = path.resolve(HERE, "..");
export const ROOT = path.resolve(HERE, "../../..");
export const TZ = "Asia/Ho_Chi_Minh";

/** DATABASE_URL from the root .env, read without printing it. */
export function rootDatabaseUrl(): string {
  const env = path.join(ROOT, ".env");
  // CI has no .env: the same variable comes from the job
  if (!existsSync(env) && process.env.DATABASE_URL) return process.env.DATABASE_URL;
  if (!existsSync(env)) throw new Error("no .env at the repository root");
  for (const line of readFileSync(env, "utf8").split("\n")) {
    const m = /^\s*DATABASE_URL\s*=\s*(.+?)\s*$/.exec(line);
    if (m) return m[1]!.replace(/^["']|["']$/g, "");
  }
  throw new Error("DATABASE_URL is not set in .env");
}

/** Same server as the root DATABASE_URL, a different database. The name must contain "test". */
export function testDatabaseUrl(name: string): string {
  if (!/test/.test(name) || /stockai_dev$/.test(name)) throw new Error(`refusing to use database "${name}"`);
  const u = new URL(rootDatabaseUrl());
  u.pathname = `/${name}`;
  return u.toString();
}

/** Drops and recreates a test database, then applies every migration. Output shows only the result. */
export function resetTestDatabase(name: string): string {
  const url = testDatabaseUrl(name);
  const admin = new URL(url);
  admin.pathname = "/postgres";
  execFileSync("psql", [admin.toString(), "-v", "ON_ERROR_STOP=1", "-qc", `DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`], { stdio: "ignore" });
  execFileSync("psql", [admin.toString(), "-v", "ON_ERROR_STOP=1", "-qc", `CREATE DATABASE "${name}"`], { stdio: "ignore" });
  execFileSync("pnpm", ["--filter", "@stockai/db", "migrate:deploy"], { cwd: ROOT, env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url }, stdio: "ignore" });
  return url;
}

export function machineInfo() {
  const cpus = os.cpus();
  return {
    platform: `${os.type()} ${os.release()} ${os.arch()}`,
    cpu: cpus[0]?.model ?? "unknown",
    logicalCpus: cpus.length,
    totalMemoryGb: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
    node: process.version,
    pnpm: "10.34.10",
  };
}

export async function postgresVersion(db: Db): Promise<string> {
  const [r] = await db.$queryRaw<{ v: string }[]>`SELECT version() AS v`;
  return r?.v.split(",")[0] ?? "unknown";
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, timeoutMs: number, everyMs = 100, what = "condition"): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
    await sleep(everyMs);
  }
}

export function openDb(url: string): Db {
  return createPrismaClient(url);
}

/**
 * Creates a store with a synthetic catalogue, one balance per product and `days` of synthetic daily sales,
 * all written with set-based SQL (the harness needs 10,000 products quickly). Returns the store id and the
 * number of sales rows written.
 */
export async function seedStore(db: Db, label: string, products: number, days: number): Promise<{ storeId: string; ownerUserId: string; rows: number }> {
  const user = await db.user.create({ data: { email: `harness-${randomUUID()}@test.invalid`, name: "Harness" } });
  const store = await db.store.create({
    data: { ownerUserId: user.id, name: label, category: "GROCERY", timezone: TZ, mode: "WEB2_VND", isSynthetic: true },
  });
  await db.membership.create({ data: { storeId: store.id, userId: user.id, role: "OWNER" } });
  const CHUNK = 2000;
  for (let from = 0; from < products; from += CHUNK) {
    const n = Math.min(CHUNK, products - from);
    await db.product.createMany({
      data: Array.from({ length: n }, (_, k) => {
        const i = from + k;
        return {
          storeId: store.id,
          sku: `SYN-${String(i).padStart(6, "0")}`,
          name: `Sản phẩm tổng hợp ${i} (SYNTHETIC)`,
          baseUnit: "gói",
          packSize: 12,
          safetyStock: 4,
          leadDays: 3,
          reviewDays: 7,
          active: true,
        };
      }),
    });
  }
  // one balance per product (counted yesterday)
  await db.$executeRaw`
    INSERT INTO inventory_balances (store_id, product_id, on_hand, version, last_counted_at, updated_at)
    SELECT p.store_id, p.id, 30 + (abs(hashtext(p.id::text)) % 60), 1, now() - interval '1 day', now()
      FROM products p WHERE p.store_id = ${store.id}::uuid`;
  // deterministic synthetic sales: qty 5–14 per product per day, the last `days` days before today (UTC date)
  const written = await db.$executeRaw`
    INSERT INTO daily_sales (id, store_id, product_id, date, qty, source, stockout_flag, missing_flag, provenance, snapshot_version)
    SELECT gen_random_uuid(), p.store_id, p.id, (CURRENT_DATE - g.d)::date,
           5 + (abs(hashtext(p.id::text || g.d::text)) % 10), 'MANUAL', false, false, 'synthetic-seed', 1
      FROM products p CROSS JOIN generate_series(1, ${days}::int) AS g(d)
     WHERE p.store_id = ${store.id}::uuid`;
  return { storeId: store.id, ownerUserId: user.id, rows: Number(written) };
}

/** Queues one forecast run for the store, the same way the web app does. */
export async function queueRun(db: Db, storeId: string, trigger: "MANUAL" = "MANUAL") {
  const asOf: YMD = localToday(TZ);
  const run = await db.$transaction((tx) => enqueueRun(tx, { storeId, asOf, trigger, requestedBy: null, dedupeKey: `harness:${randomUUID()}` }));
  return run.id;
}

export type WorkerLine = Record<string, unknown> & { msg?: string };

/** A real worker process (`node --import tsx src/index.ts`, poll mode). Its stdout is parsed as JSON lines. */
export class WorkerProcess {
  readonly lines: WorkerLine[] = [];
  readonly name: string;
  proc: ChildProcess | null = null;
  rssPeakKb = 0;
  stderr = "";
  private sampler: NodeJS.Timeout | null = null;

  /** `bundle`: run the production build (dist/index.mjs) instead of the TypeScript sources */
  constructor(name: string, env: Record<string, string>, private readonly bundle = false) {
    this.name = name;
    this.env = env;
  }
  private readonly env: Record<string, string>;

  start() {
    const env = { ...process.env, WORKER_POLL_MS: "100", FORECAST_SCHEDULER: "off", ...this.env } as Record<string, string>;
    this.proc = spawn(process.execPath, this.bundle ? ["dist/index.mjs"] : ["--import", "tsx", "src/index.ts"], { cwd: WORKER_DIR, env, stdio: ["ignore", "pipe", "pipe"] });
    let buf = "";
    this.proc.stdout!.on("data", (chunk: Buffer) => {
      buf += chunk.toString();
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line.startsWith("{")) {
          try {
            this.lines.push({ ...JSON.parse(line), worker: this.name });
          } catch {
            /* not a JSON line */
          }
        }
      }
    });
    // warnings and errors are JSON lines on stderr
    let errBuf = "";
    this.proc.stderr!.on("data", (chunk: Buffer) => {
      errBuf += chunk.toString();
      let i: number;
      while ((i = errBuf.indexOf("\n")) >= 0) {
        const line = errBuf.slice(0, i).trim();
        errBuf = errBuf.slice(i + 1);
        try {
          if (line.startsWith("{")) this.lines.push({ ...JSON.parse(line), worker: this.name });
        } catch {
          /* not a JSON line */
        }
      }
      this.stderr = (this.stderr + chunk.toString()).slice(-4000);
    });
    const pid = this.proc.pid!;
    this.sampler = setInterval(() => {
      try {
        const kb = Number(execFileSync("ps", ["-o", "rss=", "-p", String(pid)], { encoding: "utf8" }).trim());
        if (Number.isFinite(kb)) this.rssPeakKb = Math.max(this.rssPeakKb, kb);
      } catch {
        /* process gone */
      }
    }, 100);
    return this;
  }

  get pid(): number {
    return this.proc!.pid!;
  }

  /** SIGKILL: no cleanup, no finally blocks. This is the crash case. */
  kill9() {
    this.proc?.kill("SIGKILL");
    this.stopSampler();
  }

  async stop() {
    if (this.proc && this.proc.exitCode === null && this.proc.signalCode === null) {
      this.proc.kill("SIGTERM");
      await new Promise((r) => this.proc!.once("exit", r));
    }
    this.stopSampler();
  }

  private stopSampler() {
    if (this.sampler) clearInterval(this.sampler);
    this.sampler = null;
  }

  doneFor(runId: string): WorkerLine[] {
    return this.lines.filter((l) => l.msg === "forecast.done" && l.runId === runId);
  }
}

/** Stops every worker started by a harness, even when the harness fails part way. */
export function registerCleanup(workers: WorkerProcess[]) {
  const stop = () => {
    for (const w of workers) {
      try {
        w.proc?.kill("SIGKILL");
      } catch {
        /* already gone */
      }
    }
  };
  process.once("exit", stop);
  process.once("SIGINT", () => {
    stop();
    process.exit(130);
  });
}
