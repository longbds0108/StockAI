/**
 * Database latency and concurrency (ADR-004): round trip, a stock-sized transaction with the store lock, and many of
 * them at once. Use it to compare connection strings. It writes only to rows it creates and removes them.
 *   BENCH_DATABASE_URL=… pnpm --filter @stockai/worker bench:db             a real server (name must contain test|staging|bench)
 *   BENCH_LATENCY_MS=20 …                                                  adds a SIMULATED round trip through a local proxy
 */
import { randomUUID } from "node:crypto";
import { createPrismaClient, describeUrl } from "@stockai/db";
import { TcpProxy, targetOf, throughProxy } from "./tcp-proxy";

const real = process.env.BENCH_DATABASE_URL;
if (!real) throw new Error("BENCH_DATABASE_URL is not set");
// on Neon every database may be called "neondb": then say so explicitly
if (!/test|staging|bench/i.test(new URL(real).pathname) && process.env.BENCH_CONFIRM_NOT_PRODUCTION !== "yes") throw new Error("the database name must contain test, staging or bench (or set BENCH_CONFIRM_NOT_PRODUCTION=yes)");
const simulated = Number(process.env.BENCH_LATENCY_MS || 0);
const proxy = simulated ? new TcpProxy(targetOf(real), simulated / 2) : null;
const url = proxy ? throughProxy(real, await proxy.listen()) : real;
const POOL = Number(process.env.DATABASE_POOL_MAX || 5);
const db = createPrismaClient(url, { poolMax: POOL, applicationName: "stockai-bench" });

const stats = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const p = (q: number) => +s[Math.min(s.length - 1, Math.floor(s.length * q))]!.toFixed(1);
  return { n: s.length, p50: p(0.5), p95: p(0.95), max: p(1) };
};
const timed = async (fn: () => Promise<unknown>) => { const t = performance.now(); await fn(); return performance.now() - t; };

const connectMs = await timed(() => db.$queryRaw`SELECT 1`);
const rtt: number[] = [];
for (let i = 0; i < 50; i++) rtt.push(await timed(() => db.$queryRaw`SELECT 1`));

const run = randomUUID();
const tx = (lock: string) =>
  db.$transaction(async (t) => {
    await t.$queryRaw`SELECT pg_try_advisory_xact_lock(hashtext('bench'), hashtext(${lock}))`;
    await t.$queryRaw`INSERT INTO rate_limits (key_hash, count, reset_at) VALUES (encode(sha256(${run + randomUUID()}::bytea), 'hex'), 1, now()) RETURNING count`;
    await t.$queryRaw`SELECT count(*) FROM rate_limits WHERE reset_at > now() - interval '1 minute'`;
  }, { maxWait: 20_000, timeout: 30_000 });
const single: number[] = [];
for (let i = 0; i < 20; i++) single.push(await timed(() => tx(randomUUID())));
let failed = 0;
const burst: number[] = [];
const wall = await timed(() => Promise.all(Array.from({ length: 50 }, async () => burst.push(await timed(() => tx(randomUUID()).catch(() => void (failed += 1)))))));
await db.$executeRaw`DELETE FROM rate_limits WHERE reset_at <= now() AND count = 1`;
console.log(JSON.stringify({ database: describeUrl(real), simulatedRoundTripMs: simulated || "none (real network path)", pool: POOL, connectMs: +connectMs.toFixed(1), roundTripMs: stats(rtt), transactionMs: stats(single), fiftyAtOnce: { ...stats(burst), wallMs: Math.round(wall), failed } }));
await db.$disconnect();
proxy?.close();
process.exit(0);
