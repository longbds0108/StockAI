import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertChain, chainClient } from "@stockai/chain";
import { reconcileVault, settleOperation, syncVault } from "@stockai/chain/db";
import { drainFundJob, type Executor } from "@stockai/chain/fund";
import { createPrismaClient } from "@stockai/db";
import { logEvent, safeErrorMessage } from "@stockai/shared";
import { circleExecutor } from "./circle";
import { loadLocalEnv, readConfig } from "./config";
import { forEachAlone } from "./each";
import { localExecutor } from "./local";

/**
 * Payment worker (ADR-006, M5): a process of its own, apart from OCR and forecasts, with its own database role.
 *  - indexer: copies events, balances and order states of the known vaults from Arc Testnet
 *  - funding: asks the executor to fund orders the owner has already authorized on the chain
 *  - reconciliation: compares chain and database once an hour and reports differences
 * Without executor credentials it still indexes; authorized orders then wait. `--once` does one round and exits.
 */
if (!process.env.RAILWAY_ENVIRONMENT_ID) loadLocalEnv(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../.env"));
const cfg = readConfig();
const once = process.argv.includes("--once");
const workerId = `payments:${(process.env.RAILWAY_REPLICA_ID ?? "local").slice(0, 40)}:${randomUUID()}`;
const version = process.env.RAILWAY_GIT_COMMIT_SHA?.slice(0, 40) ?? null;
const startedAt = new Date();
const db = createPrismaClient(cfg.databaseUrl, { applicationName: "stockai-payments", poolMax: 4 });
const client = chainClient(cfg.rpcUrl);
const RECONCILE_MS = 60 * 60_000;
const HEARTBEAT_MS = 30_000;
const STUCK_MS = 5 * 60_000;

const log = (msg: string, meta?: Record<string, unknown>) => logEvent(/failed|error/.test(msg) ? "error" : /retry|mismatch|no_executor/.test(msg) ? "warn" : "info", msg, { workerId, ...meta });
const counts = { done: 0, failed: 0 };
let stopping = false;
let wake: () => void = () => {};
const stopped = new Promise<void>((r) => (wake = r));
const sleep = (ms: number) => {
  let t: NodeJS.Timeout;
  return Promise.race([new Promise<void>((r) => (t = setTimeout(r, ms))), stopped]).finally(() => clearTimeout(t));
};

let executor: Executor | null = null;
async function getExecutor() {
  if (executor || !cfg.signer) return executor;
  // checked against Circle at the first use: right network, right kind of wallet, right address
  executor = cfg.signer.kind === "circle" ? await circleExecutor({ ...cfg.signer, expectedAddress: cfg.executorAddress }) : await localExecutor(cfg.rpcUrl, cfg.signer.key);
  log("payments.executor_ready", { kind: cfg.signer.kind, address: executor.address });
  return executor;
}

async function fund() {
  const ex = await getExecutor();
  if (!ex) return false;
  const did = await drainFundJob({ db, client, factory: cfg.factory, executor: ex, log: (m, meta) => {
    if (m === "fund.done") counts.done++;
    if (m === "fund.failed") counts.failed++;
    log(m, meta);
  } });
  return did;
}

const alone = (kind: string) => ({ alive: () => assertChain(client), report: (id: string, e: unknown) => log("chain.one_failed", { [kind]: id, detail: safeErrorMessage(e) }), stop: () => stopping });
async function index() {
  // operations whose browser tab was closed before the result was known
  const open = await db.chainOperation.findMany({ where: { signer: "OWNER", OR: [{ state: "SUBMITTED" }, { state: "NEEDS_REVIEW", lastError: { in: ["NOT_SEEN", "REFUSED_BY_PROVIDER"] } }] }, select: { id: true }, orderBy: { updatedAt: "asc" }, take: 20 });
  await forEachAlone(open.map((o) => o.id), async (id) => void (await settleOperation(db, client, id, cfg.factory)), alone("operation"));
  const vaults = await db.chainVault.findMany({ select: { id: true }, orderBy: { syncedAt: { sort: "asc", nulls: "first" } }, take: 200 });
  await forEachAlone(vaults.map((v) => v.id), async (id) => {
    const r = await syncVault(db, client, id);
    if (r.added > 0) log("chain.events", { vault: id, added: r.added, block: r.head.toString() });
  }, alone("vault"));
  return false;
}

async function reconcile() {
  const vaults = await db.chainVault.findMany({ select: { id: true } });
  await forEachAlone(vaults.map((v) => v.id), async (id) => {
    const r = await reconcileVault(db, client, id);
    if (r.differences.length > 0) log("chain.mismatch", { vault: id, block: r.block.toString(), kinds: r.differences.map((x) => x.kind) });
  }, { ...alone("vault"), report: (id, e) => log("chain.reconcile_failed", { vault: id, detail: safeErrorMessage(e) }) });
  return false;
}

async function heartbeat(stoppedAt: Date | null = null) {
  const row = { jobs: cfg.signer ? "payments" : "indexer", version, lastSeenAt: new Date(), jobsDone: counts.done, jobsFailed: counts.failed, stoppedAt };
  await db.workerHeartbeat.upsert({ where: { workerId }, create: { workerId, startedAt, ...row }, update: row });
  return false;
}

/** Runs `step` again at once while it finds work, else after `ms`. Errors back off up to a minute and never stop the loop. */
const lanes = new Map<string, number>();
async function lane(name: string, ms: number, step: () => Promise<boolean>) {
  let errorMs = 1_000;
  while (!stopping) {
    lanes.set(name, Date.now());
    try {
      const more = await step();
      errorMs = 1_000;
      if (!more) await sleep(ms);
    } catch (e) {
      log("payments.loop_error", { lane: name, detail: safeErrorMessage(e), retryInMs: errorMs });
      await sleep(errorMs);
      errorMs = Math.min(errorMs * 2, 60_000);
    }
  }
}

const health = cfg.healthPort
  ? createServer((req, res) => {
      const stuck = [...lanes].filter(([n, at]) => n !== "reconcile" && Date.now() - at > STUCK_MS).map(([n]) => n);
      const ok = req.url === "/health" ? stuck.length === 0 : null;
      res.writeHead(ok === null ? 404 : ok ? 200 : 503, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(ok === null ? "{}" : JSON.stringify({ ok, stuck, executor: cfg.signer ? "configured" : "missing", stopping }));
    }).listen(cfg.healthPort, cfg.healthHost)
  : null;

let running: Promise<unknown> = Promise.resolve();
async function shutdown(signal: string) {
  if (stopping) process.exit(1);
  stopping = true;
  wake();
  log("payments.stopping", { signal });
  // a step cut off here is found again after two minutes: the operation row and its key are already stored
  await Promise.race([running, new Promise((r) => setTimeout(r, 20_000))]);
  await heartbeat(new Date()).catch(() => undefined);
  health?.close();
  await db.$disconnect().catch(() => undefined);
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

log("payments.start", { mode: once ? "once" : "poll", rpc: new URL(cfg.rpcUrl).host, executor: cfg.signer?.kind ?? "none", version });
if (!cfg.signer) log("payments.no_executor", { detail: "Circle credentials are not set: authorized orders are not funded" });
if (once) {
  await index();
  for (let i = 0; i < 20 && (await fund()); i++);
  await reconcile();
  await db.$disconnect();
} else {
  running = Promise.all([
    lane("fund", Math.min(cfg.pollMs, 3_000), fund),
    lane("index", cfg.pollMs, index),
    lane("reconcile", RECONCILE_MS, reconcile),
    lane("heartbeat", HEARTBEAT_MS, heartbeat),
  ]);
}
