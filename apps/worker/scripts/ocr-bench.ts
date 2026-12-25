/**
 * OCR and forecast cost on THIS machine (ADR-004): seconds, CPU seconds and peak memory of the production bundle.
 * SYNTHETIC pages. The numbers size a container; they are not measurements of Railway.
 *   pnpm --filter @stockai/worker build && pnpm --filter @stockai/worker bench:ocr
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { enqueueOcr, LocalStorageProvider, newObjectKey } from "@stockai/documents";
import { makeInvoicePng } from "@stockai/documents/fixtures";
import sharp from "sharp";
import { machineInfo, openDb, queueRun, registerCleanup, resetTestDatabase, seedStore, waitFor, WorkerProcess } from "./lib";

const url = resetTestDatabase("stockai_ocrbench_test");
const db = openDb(url);
const dir = mkdtempSync(path.join(os.tmpdir(), "stockai-ocrbench-"));
const storage = new LocalStorageProvider(dir);
const workers: WorkerProcess[] = [];
registerCleanup(workers);
const { storeId, ownerUserId } = await seedStore(db, "OCR bench (SYNTHETIC)", 200, 60);
// the same photos are read twice; a store holds each file once, so the second run has its own store
const second = await seedStore(db, "OCR bench 2 (SYNTHETIC)", 1, 1);
const base = Buffer.from(await makeInvoicePng());
const cpuSeconds = (pid: number) => {
  const t = execFileSync("ps", ["-o", "time=", "-p", String(pid)], { encoding: "utf8" }).trim().split(":").map(Number);
  return t.reduce((s, x) => s * 60 + x, 0);
};

/** 12 megapixels, JPEG. sigma 3: light sensor noise, like a phone in daylight. sigma 9: grain all over, a bad case */
async function photo(i: number, sigma = 3) {
  const page = await sharp(base).resize({ width: 3024, height: 4032, fit: "contain", background: "white" }).toBuffer();
  const noise = { create: { width: 3024, height: 4032, channels: 3 as const, background: "white", noise: { type: "gaussian" as const, mean: 235 + (i % 5), sigma } } };
  return sharp(page).composite([{ input: await sharp(noise).png().toBuffer(), blend: "multiply" }]).jpeg({ quality: 85 }).toBuffer();
}

async function run(label: string, make: (i: number) => Promise<Buffer>, n: number, concurrency: number, store = storeId) {
  const ids: string[] = [];
  let size = 0;
  for (let i = 0; i < n; i++) {
    const bytes = await make(i);
    size += bytes.length;
    const objectKey = newObjectKey(store);
    await storage.put(objectKey, bytes);
    const d = await db.document.create({ data: { storeId: store, objectKey, sha256: createHash("sha256").update(bytes).digest("hex"), contentType: label.includes("photo") ? "image/jpeg" : "image/png", sizeBytes: bytes.length, fileName: "synthetic", source: "UPLOAD", uploadedBy: ownerUserId } });
    ids.push(d.id);
  }
  const w = new WorkerProcess(label, { DATABASE_URL: url, STORAGE_DRIVER: "local", STORAGE_LOCAL_DIR: dir, WORKER_JOBS: "ocr", WORKER_CONCURRENCY: String(concurrency) }, true).start();
  workers.push(w);
  await waitFor(async () => w.lines.some((l) => l.msg === "worker.start"), 10_000, 20, "start");
  const t = Date.now();
  await db.$transaction(async (tx) => { for (const id of ids) await enqueueOcr(tx, { storeId: store, documentId: id, attempt: 1 }); });
  await waitFor(async () => (await db.document.count({ where: { id: { in: ids }, status: { in: ["QUEUED", "PROCESSING"] } } })) === 0, 120_000, 50, "all pages");
  const wall = (Date.now() - t) / 1000;
  const cpu = cpuSeconds(w.pid);
  await w.stop();
  const read = await db.extractionDraft.count({ where: { documentId: { in: ids } } });
  return { pages: label, n, read, avgMb: +(size / n / 1e6).toFixed(2), concurrency, secondsPerPage: +(wall / n).toFixed(2), cpuSecondsPerPage: +(cpu / n).toFixed(2), pagesPerHour: Math.round((n / wall) * 3600), peakRssMb: Math.round(w.rssPeakKb / 1024) };
}

const photos = await Promise.all([0, 1, 2, 3].map((i) => photo(i)));
const rows = [
  await run("clean", async (i) => sharp(base).extend({ bottom: 1 + i, background: "white" }).png().toBuffer(), 8, 1),
  await run("photo", async (i) => photos[i]!, 4, 1),
  await run("photo", async (i) => photos[i]!, 4, 2, second.storeId),
  await run("noisy photo", (i) => photo(i, 9), 1, 1),
];
console.table(rows);

// forecast lane alone, on a 200-product store with 60 days of sales
const w = new WorkerProcess("forecast", { DATABASE_URL: url, STORAGE_DRIVER: "local", STORAGE_LOCAL_DIR: dir, WORKER_JOBS: "forecast" }, true).start();
workers.push(w);
await waitFor(async () => w.lines.some((l) => l.msg === "worker.start"), 10_000, 20, "start");
const ms: number[] = [];
for (let i = 0; i < 5; i++) {
  const id = await queueRun(db, storeId);
  await waitFor(async () => w.doneFor(id).length > 0, 30_000, 20, "forecast");
  ms.push(Number(w.doneFor(id)[0]!.ms));
}
console.log(JSON.stringify({ forecast: { products: 200, days: 60, runsMs: ms, peakRssMb: Math.round(w.rssPeakKb / 1024) }, machine: machineInfo() }));
await w.stop();
await db.$disconnect();
process.exit(0);
