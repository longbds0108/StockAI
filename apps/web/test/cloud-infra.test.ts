import { randomBytes, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import {
  drainJobs, failExhaustedOcr, migrateStorage, releaseJobs, claimJob, StorageError, sweepUploads,
  type ExtractionProvider, type StorageProvider,
} from "@stockai/documents";
import { makeTextPdf, SYNTHETIC_INVOICE_LINES } from "@stockai/documents/fixtures";
import { addDays, localToday } from "@stockai/forecast";
import { drainForecastJobs } from "@stockai/forecast/job";
import type { Actor } from "@/lib/server/auth/actor";

/**
 * M3.1 (ADR-004): uploads that cannot share a transaction with the database, outages, limits and configuration.
 * The storage here is an in-memory test double. It proves what the app does with each answer from storage; it is
 * NOT evidence about Cloudflare R2.
 */
const session = vi.hoisted(() => ({ actor: null as Actor | null }));
vi.mock("@/lib/server/auth/actor", () => ({ getActor: async () => session.actor }));

const uploadsRoute = await import("@/app/api/v1/stores/[storeId]/uploads/route");
const completeRoute = await import("@/app/api/v1/stores/[storeId]/uploads/[uploadId]/complete/route");
const documentsRoute = await import("@/app/api/v1/stores/[storeId]/documents/route");
const fileRoute = await import("@/app/api/v1/stores/[storeId]/documents/[documentId]/file/route");
const linkRoute = await import("@/app/api/v1/stores/[storeId]/orders/[orderId]/supplier-link/route");
const { getDb } = await import("@/lib/server/db");
const { getEnv, resetEnvCacheForTests, devEmailTransport, emailEnabled } = await import("@/lib/server/env");
const { publicRoute } = await import("@/lib/server/http/route");
const { requireStoreAccess } = await import("@/lib/server/permissions/access");
const { clientIp, hitRateLimit } = await import("@/lib/server/rate-limit");
const { readiness, resetHealthCacheForTests } = await import("@/lib/server/health");
const { sendSignInEmail } = await import("@/lib/server/auth/email");
const { setStorageForTests } = await import("@/lib/server/services/uploads");
const { uploadEvidence } = await import("@/lib/server/services/disputes");
const orders = await import("@/lib/server/services/orders");
const quotes = await import("@/lib/server/services/quotes");
const { createSupplier } = await import("@/lib/server/services/suppliers");
const inv = await import("@/lib/server/services/inventory");
const sales = await import("@/lib/server/services/sales");
const fc = await import("@/lib/server/services/forecast");
const { makeStore, makeProduct, addMemberDirect } = await import("./factories");

const ORIGIN = "http://localhost:3000";
const ctx = <P extends object>(params: P) => ({ params: Promise.resolve(params) });
const post = (body: unknown) =>
  new Request(`${ORIGIN}/x`, { method: "POST", headers: { "content-type": "application/json", "idempotency-key": randomUUID(), origin: ORIGIN }, body: JSON.stringify(body) });

class MemoryStorage implements StorageProvider {
  readonly driver = "r2" as const;
  objects = new Map<string, Buffer>();
  down = false;
  private check() {
    if (this.down) throw new StorageError("UNAVAILABLE", "storage is down (test)");
  }
  async put(key: string, bytes: Uint8Array) {
    this.check();
    const old = this.objects.get(key);
    if (old && !old.equals(Buffer.from(bytes))) throw new StorageError("CONFLICT", "exists");
    this.objects.set(key, Buffer.from(bytes));
  }
  async get(key: string, opts?: { maxBytes?: number }) {
    this.check();
    const b = this.objects.get(key);
    if (!b) throw new StorageError("NOT_FOUND", "missing");
    if (opts?.maxBytes && b.length > opts.maxBytes) throw new StorageError("TOO_LARGE", "too large");
    return b;
  }
  async getStream(key: string) {
    return Readable.from([await this.get(key)]);
  }
  async head(key: string) {
    this.check();
    const b = this.objects.get(key);
    return b ? { size: b.length, sha256: null } : null;
  }
  async delete(key: string) {
    this.check();
    this.objects.delete(key);
  }
  async ping() {
    this.check();
  }
  async signedUpload(key: string, o: { size: number; contentType: string; expiresSeconds: number }) {
    return { url: `https://storage.invalid/${key}?X-Amz-Signature=test`, method: "PUT" as const, headers: { "content-type": o.contentType }, expiresAt: new Date(Date.now() + o.expiresSeconds * 1000) };
  }
}

let mem: MemoryStorage;
beforeEach(() => {
  mem = new MemoryStorage();
  setStorageForTests(mem);
  resetHealthCacheForTests();
});
afterEach(async () => {
  // the queue is shared by every test file: jobs left here would point at files that only existed in memory
  await getDb().outboxJob.updateMany({ where: { type: "OCR_EXTRACT", status: { in: ["PENDING", "RUNNING"] } }, data: { status: "DONE" } });
  setStorageForTests(undefined);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  resetEnvCacheForTests();
});

const png = () => sharp({ create: { width: 80, height: 60, channels: 3, background: { r: Math.floor(Math.random() * 255), g: Math.floor(Math.random() * 255), b: Math.floor(Math.random() * 255) } } }).png().toBuffer();
/** a valid PNG above 4.5 MB: noise does not compress */
const bigPng = () => sharp(randomBytes(1500 * 1200 * 3), { raw: { width: 1500, height: 1200, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer();

async function begin(storeId: string, bytes: Uint8Array, over: Record<string, unknown> = {}) {
  const res = await uploadsRoute.POST(post({ purpose: "INVOICE", size: bytes.length, contentType: "image/png", fileName: "hoa-don.png", ...over }), ctx({ storeId }));
  return { status: res.status, body: await res.json() };
}
const stagingKeyOf = async (uploadId: string) => (await getDb().storageUpload.findUniqueOrThrow({ where: { id: uploadId } })).stagingKey!;
async function complete(storeId: string, uploadId: string) {
  const res = await completeRoute.POST(post({ source: "UPLOAD" }), ctx({ storeId, uploadId }));
  return { status: res.status, body: await res.json() };
}
async function multipart(storeId: string, bytes: Uint8Array, name = "a.png") {
  const form = new FormData();
  form.set("file", new File([new Uint8Array(bytes)], name));
  const res = await documentsRoute.POST(new Request(`${ORIGIN}/x`, { method: "POST", headers: { origin: ORIGIN }, body: form }), ctx({ storeId }));
  return { status: res.status, body: await res.json() };
}

describe("large files: straight to storage, then checked by the server", () => {
  it("a file above 4.5 MB is staged, verified, stored under a new key and queued for OCR once; the download is streamed intact", async () => {
    const { store, owner } = await makeStore();
    session.actor = owner;
    const bytes = await bigPng();
    expect(bytes.length).toBeGreaterThan(4.5 * 1024 * 1024);
    const b = await begin(store.id, bytes);
    expect(b.status).toBe(201);
    expect(b.body.data.mode).toBe("direct");
    const staging = await stagingKeyOf(b.body.data.uploadId);
    expect(staging.startsWith(`uploads/${store.id}/`)).toBe(true);
    mem.objects.set(staging, bytes); // what the browser's PUT does

    const done = await complete(store.id, b.body.data.uploadId);
    expect(done.status).toBe(201);
    const doc = await getDb().document.findUniqueOrThrow({ where: { id: done.body.data.id } });
    expect(doc.objectKey).not.toBe(staging);
    expect([...mem.objects.keys()]).toEqual([doc.objectKey]); // no staging copy left
    expect(await getDb().outboxJob.count({ where: { aggregateId: doc.id } })).toBe(1);

    const file = await fileRoute.GET(new Request(`${ORIGIN}/x`, { headers: { origin: ORIGIN } }), ctx({ storeId: store.id, documentId: doc.id }));
    expect(Buffer.from(await file.arrayBuffer()).equals(bytes)).toBe(true);
    // finishing twice does not create a second document
    expect((await complete(store.id, b.body.data.uploadId)).status).toBe(410);
    expect(await getDb().document.count({ where: { storeId: store.id } })).toBe(1);
  });

  it("the signed URL is never stored: not in idempotency records, the upload row or the audit log", async () => {
    const { store, owner } = await makeStore();
    session.actor = owner;
    const b = await begin(store.id, await png());
    expect(b.body.data.url).toContain("X-Amz-Signature");
    const [r] = await getDb().$queryRaw<{ n: bigint }[]>`
      SELECT (SELECT count(*) FROM idempotency_records WHERE response_body::text LIKE '%X-Amz-%')
           + (SELECT count(*) FROM storage_uploads u WHERE u::text LIKE '%X-Amz-%')
           + (SELECT count(*) FROM audit_events a WHERE a::text LIKE '%X-Amz-%') AS n`;
    expect(Number(r!.n)).toBe(0);
  });

  it("content decides, not the declared type: a disguised file is refused and its bytes are removed", async () => {
    const { store, owner } = await makeStore();
    session.actor = owner;
    const fake = Buffer.from("<html><script>alert(1)</script></html>");
    const b = await begin(store.id, fake);
    mem.objects.set(await stagingKeyOf(b.body.data.uploadId), fake);
    const done = await complete(store.id, b.body.data.uploadId);
    expect(done.status).toBe(415);
    expect(mem.objects.size).toBe(0);
    expect(await getDb().document.count({ where: { storeId: store.id } })).toBe(0);
  });

  it("a different size than announced is refused; an oversized or unknown type never gets a URL", async () => {
    const { store, owner } = await makeStore();
    session.actor = owner;
    const bytes = await png();
    const b = await begin(store.id, bytes);
    mem.objects.set(await stagingKeyOf(b.body.data.uploadId), Buffer.concat([bytes, Buffer.from("x")]));
    expect((await complete(store.id, b.body.data.uploadId)).body.error.code).toBe("FILE_TOO_LARGE");
    expect(mem.objects.size).toBe(0);
    expect((await begin(store.id, bytes, { size: 11 * 1024 * 1024 })).body.error.code).toBe("FILE_TOO_LARGE");
    expect((await begin(store.id, bytes, { contentType: "text/html" })).body.error.code).toBe("UNSUPPORTED_FILE");
  });

  it("another store, another member and a role without the permission cannot use an upload", async () => {
    const a = await makeStore();
    const b = await makeStore();
    const bytes = await png();
    session.actor = a.owner;
    const up = await begin(a.store.id, bytes);
    mem.objects.set(await stagingKeyOf(up.body.data.uploadId), bytes);
    // another tenant: neither through its own store nor through store A
    session.actor = b.owner;
    expect((await complete(b.store.id, up.body.data.uploadId)).status).toBe(404);
    expect((await complete(a.store.id, up.body.data.uploadId)).status).toBe(404);
    // a colleague in the same store did not start it
    session.actor = await addMemberDirect(a.store.id, "MANAGER");
    expect((await complete(a.store.id, up.body.data.uploadId)).status).toBe(404);
    // a read-only role gets no URL at all
    session.actor = await addMemberDirect(a.store.id, "VIEWER");
    expect((await begin(a.store.id, bytes)).status).toBe(403);
    expect((await begin(a.store.id, bytes, { purpose: "EVIDENCE" })).status).toBe(403);
    expect(await getDb().document.count({ where: { storeId: { in: [a.store.id, b.store.id] } } })).toBe(0);
  });
});

describe("file stored but the database failed", () => {
  it("a failed transaction leaves no document, no job and no file", async () => {
    const { store, owner } = await makeStore();
    session.actor = owner;
    const db = getDb();
    await db.$executeRawUnsafe(`CREATE FUNCTION test_fail_job() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.store_id = '${store.id}' THEN RAISE EXCEPTION 'injected'; END IF; RETURN NEW; END $$`);
    await db.$executeRawUnsafe(`CREATE TRIGGER test_fail_job BEFORE INSERT ON outbox_jobs FOR EACH ROW EXECUTE FUNCTION test_fail_job()`);
    try {
      expect((await multipart(store.id, await png())).status).toBe(500);
    } finally {
      await db.$executeRawUnsafe(`DROP TRIGGER test_fail_job ON outbox_jobs`);
      await db.$executeRawUnsafe(`DROP FUNCTION test_fail_job()`);
    }
    expect(mem.objects.size).toBe(0);
    expect(await db.document.count({ where: { storeId: store.id } })).toBe(0);
    expect((await db.storageUpload.findFirstOrThrow({ where: { storeId: store.id } })).status).toBe("DELETED");
  });

  it("a process that dies after storing the file: the sweep deletes the orphan after it expires, and nothing else", async () => {
    const { store, owner } = await makeStore();
    session.actor = owner;
    const db = getDb();
    const kept = await multipart(store.id, await png());
    expect(kept.status).toBe(201);
    const keptKey = (await db.document.findUniqueOrThrow({ where: { id: kept.body.data.id } })).objectKey;
    const orphan = `${store.id}/${randomUUID()}`;
    mem.objects.set(orphan, Buffer.from("orphan"));
    const row = await db.storageUpload.create({ data: { storeId: store.id, createdBy: owner.userId, purpose: "INVOICE", objectKey: orphan, expiresAt: new Date(Date.now() + 60_000) } });
    await sweepUploads(db, mem, 1000);
    expect(mem.objects.has(orphan)).toBe(true); // not expired yet: the upload may still be running
    await db.storageUpload.updateMany({ where: { storeId: store.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await sweepUploads(db, mem, 1000);
    expect(mem.objects.has(orphan)).toBe(false);
    expect(mem.objects.has(keptKey)).toBe(true);
    expect((await db.storageUpload.findUniqueOrThrow({ where: { id: row.id } })).status).toBe("DELETED");
  });

  it("the sweep keeps its work for later when storage is down", async () => {
    const { store, owner } = await makeStore();
    const db = getDb();
    const key = `${store.id}/${randomUUID()}`;
    mem.objects.set(key, Buffer.from("x"));
    const row = await db.storageUpload.create({ data: { storeId: store.id, createdBy: owner.userId, purpose: "INVOICE", objectKey: key, expiresAt: new Date(Date.now() - 1000) } });
    mem.down = true;
    expect((await sweepUploads(db, mem, 1000)).failed).toBeGreaterThan(0);
    mem.down = false;
    await db.storageUpload.update({ where: { id: row.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await sweepUploads(db, mem, 1000);
    expect(mem.objects.has(key)).toBe(false);
  });
});

describe("outages", () => {
  const pdf: ExtractionProvider = { name: "test", supports: () => true, extract: async () => ({ provider: "test", pageCount: 1, meanConfidence: 1, lines: SYNTHETIC_INVOICE_LINES.map((text) => ({ text, page: 1, confidence: 1 })) }) } as unknown as ExtractionProvider;

  it("storage down during an upload: 503, no document, and a retry works once it is back", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { store, owner } = await makeStore();
    session.actor = owner;
    const bytes = await png();
    mem.down = true;
    const failed = await multipart(store.id, bytes);
    expect(failed.status).toBe(503);
    expect(failed.body.error.code).toBe("SERVICE_UNAVAILABLE");
    expect(await getDb().document.count({ where: { storeId: store.id } })).toBe(0);
    mem.down = false;
    expect((await multipart(store.id, bytes)).status).toBe(201);
  });

  it("storage down during OCR: the job waits without using an attempt, then finishes", async () => {
    const { store, owner } = await makeStore();
    session.actor = owner;
    const up = await multipart(store.id, makeTextPdf([...SYNTHETIC_INVOICE_LINES, randomUUID()]), "a.pdf");
    const db = getDb();
    const deps = { db, storage: mem, providers: [pdf] };
    mem.down = true;
    await drainJobs(deps, 200);
    const job = await db.outboxJob.findFirstOrThrow({ where: { aggregateId: up.body.data.id } });
    expect(job).toMatchObject({ status: "PENDING", attempts: 0, lastError: "STORAGE_UNAVAILABLE" });
    expect((await db.document.findUniqueOrThrow({ where: { id: up.body.data.id } })).status).toBe("QUEUED");
    mem.down = false;
    await db.outboxJob.update({ where: { id: job.id }, data: { dueAt: new Date(Date.now() - 1000) } });
    await drainJobs(deps, 200);
    expect((await db.document.findUniqueOrThrow({ where: { id: up.body.data.id } })).status).toBe("NEEDS_REVIEW");
    expect(await db.extractionDraft.count({ where: { documentId: up.body.data.id } })).toBe(1);
  });

  it("shutdown hands a job back at once without using an attempt; a job out of attempts fails its document", async () => {
    const { store, owner } = await makeStore();
    session.actor = owner;
    const db = getDb();
    await drainJobs({ db, storage: mem, providers: [pdf] }, 200);
    const up = await multipart(store.id, await png());
    const claimed = await claimJob(db);
    expect(claimed?.aggregate_id).toBe(up.body.data.id);
    expect(await claimJob(db)).toBeNull();
    expect(await releaseJobs(db, [claimed!.id])).toBe(1);
    const again = await claimJob(db);
    expect(again).toMatchObject({ id: claimed!.id, attempts: 1 });
    // it killed its worker every time
    await db.outboxJob.update({ where: { id: again!.id }, data: { attempts: again!.max_attempts, lockedAt: new Date(Date.now() - 3_600_000) } });
    expect(await failExhaustedOcr(db)).toBeGreaterThanOrEqual(1);
    expect(await db.document.findUniqueOrThrow({ where: { id: up.body.data.id } })).toMatchObject({ status: "FAILED", lastError: "ATTEMPTS_EXHAUSTED" });
  });

  it("a database or storage outage inside any route is a 503 without internals", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const err of [Object.assign(new Error("Can't reach database server at postgresql://u:secretpw@db.host/x"), { code: "P1001" }), new StorageError("UNAVAILABLE", "timeout")]) {
      const res = await publicRoute(async () => { throw err; })(new Request(`${ORIGIN}/x`, { headers: { origin: ORIGIN } }), ctx({}));
      expect(res.status).toBe(503);
      expect(JSON.stringify(await res.json())).not.toMatch(/secretpw|db\.host|timeout/);
    }
    expect(JSON.stringify(log.mock.calls)).not.toContain("secretpw");
  });

  it("readiness names the failing dependency; a missing worker does not take the site down", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await readiness()).toMatchObject({ ready: true, checks: { config: "ok", database: "ok", timezone: "ok", storage: "ok" } });
    resetHealthCacheForTests();
    mem.down = true;
    expect(await readiness()).toMatchObject({ ready: false, checks: { database: "ok", storage: "fail" } });
    // storage not configured yet: the database is still reported
    vi.stubEnv("STORAGE_DRIVER", "r2");
    resetEnvCacheForTests();
    expect(await readiness()).toMatchObject({ ready: false, checks: { config: "fail", database: "ok", timezone: "ok" } });
  });
});

describe("evidence integrity", () => {
  it("a stored evidence file that no longer matches its hash is not served", async () => {
    const { store, owner } = await makeStore();
    const access = await requireStoreAccess(owner, store.id, "order.receive");
    const e = await uploadEvidence(access, { bytes: await png(), fileName: "giao-hang.png" });
    const { readEvidence } = await import("@/lib/server/services/disputes");
    await expect(readEvidence(access, e.id)).resolves.toBeTruthy();
    const key = (await getDb().document.findUniqueOrThrow({ where: { id: e.id } })).objectKey;
    mem.objects.set(key, Buffer.from("tampered"));
    await expect(readEvidence(access, e.id)).rejects.toMatchObject({ code: "INTERNAL" });
  });
});

describe("moving documents between storages", () => {
  it("dry run changes nothing; apply copies and verifies; a second run finds everything; damage is reported, never hidden", async () => {
    const { store, owner } = await makeStore();
    session.actor = owner;
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) ids.push((await multipart(store.id, await png())).body.data.id);
    const rows = await getDb().document.findMany({ where: { id: { in: ids } }, orderBy: { createdAt: "asc" } });
    const from = mem;
    const to = new MemoryStorage();
    // the database also holds other tests' documents, whose files are elsewhere: look at these four only
    const run = async (apply: boolean) => {
      const r = await migrateStorage(getDb(), from, to, { apply });
      return { ...r, mine: r.problems.filter((p) => ids.includes(p.documentId)) };
    };
    const before = new Map(from.objects);
    const dry = await run(false);
    expect(dry.toCopy).toBe(4);
    expect(to.objects.size).toBe(0);

    from.objects.set(rows[0]!.objectKey, Buffer.from("damaged"));
    from.objects.delete(rows[1]!.objectKey);
    to.objects.set(rows[2]!.objectKey, Buffer.from("something else"));
    const partial = await run(true);
    expect(partial.copied).toBe(1);
    expect(partial.mine).toEqual(
      expect.arrayContaining([
        { documentId: rows[0]!.id, problem: "SOURCE_CORRUPT" },
        { documentId: rows[1]!.id, problem: "SOURCE_MISSING" },
        { documentId: rows[2]!.id, problem: "TARGET_DIFFERENT" },
      ]),
    );
    expect(to.objects.get(rows[2]!.objectKey)!.toString()).toBe("something else"); // never overwritten

    from.objects = new Map(before);
    to.objects.delete(rows[2]!.objectKey);
    expect((await run(true)).mine).toEqual([]);
    const again = await run(true);
    expect(again).toMatchObject({ present: 4, copied: 0 });
    expect(from.objects).toEqual(before); // the source is only read
    for (const r of rows) expect(to.objects.get(r.objectKey)!.equals(before.get(r.objectKey)!)).toBe(true);
  });
});

describe("rate limits and client addresses", () => {
  it("parallel calls are all counted; the window resets", async () => {
    const key = `t:${randomUUID()}`;
    const over = await Promise.all(Array.from({ length: 30 }, () => hitRateLimit(key, 20, 60_000)));
    expect(over.filter(Boolean)).toHaveLength(10);
    const short = `t:${randomUUID()}`;
    await hitRateLimit(short, 1, 50);
    await new Promise((r) => setTimeout(r, 80));
    expect(await hitRateLimit(short, 1, 50)).toBe(false);
  });

  it("the forwarded address is used only behind a trusted proxy; IPv6 is grouped by /64", () => {
    const h = (v: string) => new Headers({ "x-forwarded-for": v });
    expect(clientIp(h("203.0.113.9"))).toBeNull();
    vi.stubEnv("VERCEL", "1");
    expect(clientIp(h("203.0.113.9, 10.0.0.1"))).toBe("203.0.113.9");
    expect(clientIp(h("2001:db8:1:2:aaaa::1"))).toBe(clientIp(h("2001:db8:1:2:bbbb:0:0:9")));
    expect(clientIp(h("2001:db8:1:3::1"))).not.toBe(clientIp(h("2001:db8:1:2::1")));
    expect(clientIp(h("<script>"))).toBeNull();
  });
});

describe("hosted configuration fails closed", () => {
  const good = {
    VERCEL: "1", APP_ENV: "staging", APP_URL: "https://staging.example.com", DATABASE_URL: "postgresql://u:pw-value@ep-x-pooler.ap-southeast-1.aws.neon.tech/stockai",
    STORAGE_DRIVER: "r2", STORAGE_ENDPOINT: "https://acc.r2.cloudflarestorage.com", STORAGE_BUCKET: "b", STORAGE_ACCESS_KEY: "ak-value", STORAGE_SECRET_KEY: "sk-value",
  };
  const load = (over: Record<string, string> = {}) => {
    for (const [k, v] of Object.entries({ ...good, ...over })) vi.stubEnv(k, v);
    resetEnvCacheForTests();
    return getEnv();
  };

  it("accepts a complete hosted configuration, with email sign-in off until a provider is set", () => {
    expect(load().STORAGE_DRIVER).toBe("r2");
    expect(emailEnabled()).toBe(false);
    load({ EMAIL_PROVIDER: "resend", RESEND_API_KEY: "re_x", EMAIL_FROM: "StockAI <login@example.com>" });
    expect(emailEnabled()).toBe(true);
  });

  it.each([
    ["local disk storage", { STORAGE_DRIVER: "local" }, "STORAGE_DRIVER"],
    ["local mode (shows sign-in links)", { APP_ENV: "local" }, "APP_ENV"],
    ["plain http", { APP_URL: "http://staging.example.com" }, "APP_URL"],
    ["a local database", { DATABASE_URL: "postgresql://u@localhost:5432/x" }, "DATABASE_URL"],
    ["missing R2 credentials", { STORAGE_SECRET_KEY: "" }, "STORAGE_SECRET_KEY"],
    ["an email provider without a key", { EMAIL_PROVIDER: "resend" }, "RESEND_API_KEY"],
    ["Gmail without an address", { EMAIL_PROVIDER: "gmail", GMAIL_USER: "", GMAIL_APP_PASSWORD: "abcdabcdabcdabcd" }, "GMAIL_USER"],
    ["Gmail with an ordinary password", { EMAIL_PROVIDER: "gmail", GMAIL_USER: "shop@gmail.com", GMAIL_APP_PASSWORD: "pw-value-123" }, "GMAIL_APP_PASSWORD"],
    ["any other chain", { ARC_CHAIN_ID: "5042001" }, "ARC_CHAIN_ID"],
  ])("refuses %s and names the setting, never a value", (_n, over, field) => {
    let msg = "";
    try {
      load(over as Record<string, string>);
    } catch (e) {
      msg = (e as Error).message;
    }
    expect(msg).toContain(field);
    expect(msg).not.toMatch(/pw-value|ak-value|sk-value/);
  });

  it("a failed sign-in email reports the status only, never the code", async () => {
    load({ EMAIL_PROVIDER: "resend", RESEND_API_KEY: "re_secret", EMAIL_FROM: "login@example.com" });
    const ok = vi.fn(async (...args: [unknown, RequestInit?]) => new Response(JSON.stringify({ n: args.length }), { status: 200 }));
    await sendSignInEmail("a@test.local", "048213", { fetch: ok as never });
    const sent = JSON.parse(String(ok.mock.calls[0]![1]!.body)) as { text: string; subject: string };
    expect(sent).toMatchObject({ to: ["a@test.local"], from: "login@example.com", subject: expect.stringContaining("048213") });
    // a code only, no link that a mail scanner could follow
    expect(sent.text).toContain("048213");
    expect(sent.text).not.toMatch(/https?:/);
    const err = await sendSignInEmail("a@test.local", "048213", { fetch: (async () => new Response("no", { status: 422 })) as never }).catch((e: Error) => e);
    expect(String((err as Error).message)).toContain("422");
    expect(String((err as Error).message)).not.toMatch(/048213|re_secret/);
  });

  it("Gmail sends the code from its own account, encrypted, and a refusal names the status only", async () => {
    load({ EMAIL_PROVIDER: "gmail", GMAIL_USER: "shop@gmail.com", GMAIL_APP_PASSWORD: "abcd efgh ijkl mnop" });
    const smtp = vi.fn(async (...args: unknown[]) => (args.length ? ("sent" as const) : 0));
    await sendSignInEmail("a@test.local", "048213", { smtp: smtp as never });
    const [server, mail] = smtp.mock.calls[0]! as [object, { to: string; text: string }];
    expect(server).toEqual({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user: "shop@gmail.com", pass: "abcdefghijklmnop" } });
    expect(mail.to).toBe("a@test.local");
    expect(mail.text).toContain("048213");
    const err = await sendSignInEmail("a@test.local", "048213", { smtp: (async () => 535) as never }).catch((e: Error) => e);
    expect(String((err as Error).message)).toContain("535");
    expect(String((err as Error).message)).not.toMatch(/048213|abcdefgh|shop@/);
  });

  it("with a provider the code is never shown on the page, not even in local development", () => {
    load({ APP_ENV: "local", VERCEL: "", EMAIL_PROVIDER: "" });
    expect(devEmailTransport()).toBe(true);
    load({ APP_ENV: "local", VERCEL: "", EMAIL_PROVIDER: "gmail", GMAIL_USER: "shop@gmail.com", GMAIL_APP_PASSWORD: "abcdefghijklmnop" });
    expect(devEmailTransport()).toBe(false);
  });
});

describe("orders", () => {
  const TZ = "Asia/Ho_Chi_Minh";
  async function forecastStore() {
    const { store, owner } = await makeStore("Forecast change");
    session.actor = owner;
    const p = await makeProduct(owner, store.id, { packSize: 1, safetyStock: 5, leadDays: 2, reviewDays: 7 });
    const access = await requireStoreAccess(owner, store.id, "order.approve");
    await inv.recordMovement(access, { productId: p.id, type: "OPENING", qty: 5 });
    for (let i = 1; i <= 30; i++) await sales.recordDailySales(access, { date: addDays(localToday(TZ), -i), deductStock: false, lines: [{ productId: p.id, qty: 10 }] });
    await fc.requestForecastRun(access);
    await drainForecastJobs({ db: getDb() }, 200);
    const supplier = await createSupplier(access, { name: "NCC (SYNTHETIC)", phone: "0900000001" });
    const q = await quotes.createQuote(access, { supplierId: supplier.id, expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(), shippingFeeMinor: 0, lines: [{ productId: p.id, unitPriceMinor: 1000, moqUnits: 1, leadDays: 2 }] });
    await quotes.confirmQuote(access, q.id, (await quotes.getQuote(access, q.id)).version);
    return { store, owner, access, p, supplierId: supplier.id as string, quoteId: q.id };
  }

  it("the forecast changes between creating and approving an order: the order keeps its quantity, run and hash", async () => {
    const s = await forecastStore();
    const db = getDb();
    const made = await orders.createOrderFromForecast(s.access, { supplierId: s.supplierId, quoteId: s.quoteId });
    expect(made.runStale).toBe(false);
    const qty = made.order.lines[0]!.qtyOrdered;
    const before = await db.purchaseOrder.findUniqueOrThrow({ where: { id: made.order.id } });

    // a count finds far more stock: the next run no longer recommends an order
const item = await inv.getInventoryItem(s.access, s.p.id);
    await inv.recordCount(s.access, { productId: s.p.id, countedQty: 1000, expectedVersion: item.version });
    await fc.requestForecastRun(s.access);
    await drainForecastJobs({ db }, 200);
    const newRun = await db.forecastRun.findFirstOrThrow({ where: { storeId: s.store.id, status: "DONE" }, orderBy: { completedAt: "desc" } });
    expect(newRun.id).not.toBe(before.sourceRunId);

    const submitted = await orders.submitOrder(s.access, made.order.id, made.order.version);
    expect(submitted.lines[0]!.qtyOrdered).toBe(qty);
    expect(submitted.contentHash).toBe(made.order.contentHash);
    const approved = await orders.approveOrder(s.access, submitted.id, { revision: submitted.revision, approvedHash: submitted.contentHash });
    expect(approved.lines[0]!.qtyOrdered).toBe(qty);
    expect((await db.purchaseOrder.findUniqueOrThrow({ where: { id: made.order.id } })).sourceRunId).toBe(before.sourceRunId);
  });

  it("data that changed after the last run is reported when an order is created from it", async () => {
    const s = await forecastStore();
    await sales.recordDailySales(s.access, { date: addDays(localToday(TZ), -31), deductStock: false, lines: [{ productId: s.p.id, qty: 40 }] });
    expect((await orders.createOrderFromForecast(s.access, { supplierId: s.supplierId, quoteId: s.quoteId })).runStale).toBe(true);
  });

  it("a supplier link created through the API leaves no raw token in the database; the URL carries it after #", async () => {
    const s = await forecastStore();
    const made = await orders.createOrderFromForecast(s.access, { supplierId: s.supplierId, quoteId: s.quoteId });
    const sub = await orders.submitOrder(s.access, made.order.id, made.order.version);
    await orders.approveOrder(s.access, sub.id, { revision: sub.revision, approvedHash: sub.contentHash });
    const res = await linkRoute.POST(post({}), ctx({ storeId: s.store.id, orderId: made.order.id }));
    expect(res.status).toBe(201);
    const url = new URL((await res.json()).data.url);
    const token = url.hash.slice(1);
    expect(url.pathname + url.search).toBe("/supplier");
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const tables = await getDb().$queryRaw<{ t: string }[]>`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`;
    for (const { t } of tables) {
      const [r] = await getDb().$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM "${t}" x WHERE position($1 in x::text) > 0`, token);
      expect([t, Number(r!.n)]).toEqual([t, 0]);
    }
  });
});
