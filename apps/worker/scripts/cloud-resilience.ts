/**
 * M3.1 worker failure drills (ADR-004). Real worker processes from the production bundle, a real test database
 * (`stockai_resilience_test`, recreated on each run) and SYNTHETIC invoices. No cloud service is involved: the
 * "database outage" cuts a local TCP proxy, the "storage outage" is the R2 driver pointed at a closed local port.
 *   pnpm --filter @stockai/worker build && pnpm --filter @stockai/worker resilience
 */
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { enqueueOcr, LocalStorageProvider, newObjectKey } from "@stockai/documents";
import { makeInvoicePng } from "@stockai/documents/fixtures";
import sharp from "sharp";
import { openDb, registerCleanup, resetTestDatabase, seedStore, sleep, waitFor, WORKER_DIR, WorkerProcess } from "./lib";
import { TcpProxy, targetOf, throughProxy } from "./tcp-proxy";

if (!existsSync(path.join(WORKER_DIR, "dist/index.mjs"))) throw new Error("build the worker first: pnpm --filter @stockai/worker build");
const url = resetTestDatabase("stockai_resilience_test");
const db = openDb(url);
const dir = mkdtempSync(path.join(os.tmpdir(), "stockai-resilience-"));
const storage = new LocalStorageProvider(dir);
const workers: WorkerProcess[] = [];
registerCleanup(workers);
const results: { name: string; ok: boolean; detail: string }[] = [];
const check = (name: string, ok: boolean, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
};
let port = 3200;
function worker(name: string, env: Record<string, string> = {}) {
  const healthPort = String(port++);
  const w = new WorkerProcess(name, { DATABASE_URL: url, STORAGE_DRIVER: "local", STORAGE_LOCAL_DIR: dir, WORKER_HEALTH_PORT: healthPort, WORKER_POLL_MAX_MS: "200", ...env }, true).start();
  workers.push(w);
  const probe = async (p: string) => fetch(`http://127.0.0.1:${healthPort}${p}`).then((r) => r.status, () => 0);
  return Object.assign(w, { probe });
}
const exitOf = (w: WorkerProcess) => new Promise<number | null>((r) => (w.proc!.exitCode !== null ? r(w.proc!.exitCode) : w.proc!.once("exit", (c) => r(c))));

const { storeId, ownerUserId } = await seedStore(db, "Resilience (SYNTHETIC)", 3, 1);
const base = await makeInvoicePng();
/** `slow`: a tall page of repeated invoices, so the drill can hit the worker in the middle of OCR */
async function newDocument(slow = false) {
  const { width, height } = await sharp(base).metadata();
  const n = slow ? 6 : 1;
  const bytes = await sharp({ create: { width: width!, height: height! * n + 1 + Math.floor(Math.random() * 1e2), channels: 3, background: "white" } })
    .composite(Array.from({ length: n }, (_, i) => ({ input: Buffer.from(base), left: 0, top: i * height! })))
    .withMetadata({ exif: { IFD0: { ImageDescription: randomUUID() } } })
    .png()
    .toBuffer();
  const objectKey = newObjectKey(storeId);
  await storage.put(objectKey, bytes);
  return db.$transaction(async (tx) => {
    const d = await tx.document.create({
      data: { storeId, objectKey, sha256: createHash("sha256").update(bytes).digest("hex"), contentType: "image/png", sizeBytes: bytes.length, fileName: "synthetic.png", source: "UPLOAD", uploadedBy: ownerUserId },
    });
    await enqueueOcr(tx, { storeId, documentId: d.id, attempt: 1 });
    return d.id;
  });
}
const doc = (id: string) => db.document.findUniqueOrThrow({ where: { id } });
const job = (id: string) => db.outboxJob.findFirstOrThrow({ where: { aggregateId: id } });
const drafts = (id: string) => db.extractionDraft.count({ where: { documentId: id } });
const processing = (id: string) => waitFor(async () => (await doc(id)).status === "PROCESSING", 15_000, 10, "OCR to start");
const reviewed = (id: string, ms = 40_000) => waitFor(async () => (await doc(id)).status === "NEEDS_REVIEW", ms, 50, "OCR to finish");

/* 1. crash: SIGKILL in the middle of OCR, another worker takes the stale job over */
{
  const id = await newDocument(true);
  const a = worker("crash-a");
  await processing(id);
  await sleep(300);
  a.kill9();
  check("crash: the job was in progress and nothing was written", (await job(id)).status === "RUNNING" && (await drafts(id)) === 0);
  const b = worker("crash-b", { OCR_JOB_STALE_MS: "1500" });
  await reviewed(id);
  check("crash: another worker finishes it after the stale window, one draft", (await drafts(id)) === 1 && (await job(id)).attempts === 2, `attempts ${(await job(id)).attempts}`);
  await b.stop();
}

/* 2. deploy: SIGTERM, the running job finishes within the grace period */
{
  const id = await newDocument(true);
  const a = worker("term-a");
  await processing(id);
  a.proc!.kill("SIGTERM");
  const code = await exitOf(a);
  check("SIGTERM: the running job finishes, then the process exits 0", code === 0 && (await doc(id)).status === "NEEDS_REVIEW" && (await job(id)).attempts === 1, `exit ${code}`);
  const hb = await db.workerHeartbeat.findFirstOrThrow({ orderBy: { startedAt: "desc" } });
  check("SIGTERM: the heartbeat row records the stop and the job count", hb.stoppedAt !== null && hb.jobsDone === 1);
}

/* 3. deploy with no time left: the job is handed back without using an attempt */
{
  const id = await newDocument(true);
  const a = worker("release-a", { WORKER_SHUTDOWN_GRACE_MS: "0" });
  await processing(id);
  a.proc!.kill("SIGTERM");
  const code = await exitOf(a);
  const j = await job(id);
  check("grace over: the job is handed back at once, no attempt used", code === 0 && j.status === "PENDING" && j.attempts === 0, `exit ${code}, ${j.status}, attempts ${j.attempts}`);
  const t = Date.now();
  const b = worker("release-b");
  await reviewed(id);
  check("grace over: the next worker finishes it without waiting for the 10-minute stale window", (await drafts(id)) === 1, `${Date.now() - t} ms`);
  await b.stop();
}

/* 4. database outage while idle and in the middle of OCR */
{
  const proxy = new TcpProxy(targetOf(url));
  const w = worker("db-outage", { DATABASE_URL: throughProxy(url, await proxy.listen()), OCR_JOB_STALE_MS: "2000" });
  await waitFor(async () => (await w.probe("/ready")) === 200, 10_000, 50, "worker ready");
  const id = await newDocument(true);
  await processing(id);
  proxy.cut();
  await waitFor(async () => w.lines.some((l) => l.msg === "worker.loop_error"), 20_000, 50, "the outage to be noticed");
  await sleep(2000);
  check("database down: the worker stays up and is not restarted by its health check", (await w.probe("/health")) === 200 && w.proc!.exitCode === null);
  const during = await newDocument();
  proxy.restore();
  await reviewed(id);
  await reviewed(during);
  check("database back: the interrupted job and a new one both finish, one draft each", (await drafts(id)) === 1 && (await drafts(during)) === 1);
  check("database down: no connection string in the logs", !JSON.stringify(w.lines).includes(new URL(url).username + ":"));
  await w.stop();
  proxy.close();
}

/* 5. storage unreachable: real R2 driver, closed port */
{
  const id = await newDocument();
  const secret = "synthetic-secret-value";
  const a = worker("storage-down", { STORAGE_DRIVER: "r2", STORAGE_ENDPOINT: "http://127.0.0.1:9", STORAGE_BUCKET: "none", STORAGE_ACCESS_KEY: "synthetic", STORAGE_SECRET_KEY: secret, STORAGE_SWEEP: "off" });
  await waitFor(async () => a.lines.some((l) => l.msg === "ocr.deferred"), 30_000, 50, "the job to be deferred");
  await waitFor(async () => (await job(id)).status === "PENDING", 5000, 50, "the job to be pending");
  const j = await job(id);
  check("storage unreachable: the job waits, no attempt used, document not failed", j.attempts === 0 && (await doc(id)).status === "QUEUED" && j.lastError === "STORAGE_UNAVAILABLE");
  check("storage unreachable: no secret in the logs", !JSON.stringify(a.lines).includes(secret));
  await a.stop();
  await db.outboxJob.update({ where: { id: j.id }, data: { dueAt: new Date(0) } });
  const b = worker("storage-back");
  await reviewed(id);
  check("storage back: the document is read", (await drafts(id)) === 1);
  await b.stop();
}

/* 6. two workers, one queue */
{
  const ids = await Promise.all(Array.from({ length: 12 }, () => newDocument()));
  const pair = [worker("pair-a"), worker("pair-b")];
  await Promise.all(ids.map((id) => reviewed(id, 60_000)));
  const done = pair.map((w) => w.lines.filter((l) => l.msg === "ocr.done").length);
  const total = await db.extractionDraft.count({ where: { documentId: { in: ids } } });
  check("two workers: 12 documents, each read exactly once", total === 12 && done[0]! + done[1]! === 12 && done.every((n) => n > 0), `split ${done.join("/")}`);
  await Promise.all(pair.map((w) => w.stop()));
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
await db.$disconnect();
process.exit(failed ? 1 : 0);
