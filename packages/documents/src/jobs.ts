import { createHash } from "node:crypto";
import { isCurrencyCode } from "@stockai/shared";
import { matchProducts, parseInvoiceText, pickSuggested, suggestUnitsPerUnit, type InvoiceDraft, type MatchableProduct, type ProductCandidate } from "@stockai/domain";
import { Prisma, type Db } from "@stockai/db";
import { ExtractionError, type ExtractionProvider } from "./extract";
import type { AcceptedType } from "./sniff";
import { OCR_JOB } from "./queue";
import { StorageError, type StorageProvider } from "./storage-types";

/**
 * Outbox worker for OCR (spec §2/§4). Jobs are claimed with FOR UPDATE SKIP LOCKED, so several
 * workers never run the same job; a job stuck RUNNING longer than STALE_MS is claimable again.
 * The job only writes a draft and the document status: it never writes stock.
 */
const DEFAULT_STALE_MS = 10 * 60 * 1000;
/** A RUNNING claim older than this is taken over. OCR_JOB_STALE_MS (min 1000) exists for the crash tests. */
export function ocrStaleMs(): number {
  const v = Number(process.env.OCR_JOB_STALE_MS);
  return Number.isFinite(v) && v >= 1000 ? v : DEFAULT_STALE_MS;
}
const BACKOFF_MS = [15_000, 60_000, 300_000];
/** Storage outage: wait and try again without using up an attempt, for at most a day. */
const STORAGE_DEFER_MS = 30_000;
const STORAGE_DEFER_MAX_AGE_MS = 24 * 60 * 60 * 1000;

type Tx = Prisma.TransactionClient;
export type JobDeps = {
  db: Db;
  storage: StorageProvider;
  providers: ExtractionProvider[];
  /** ids of jobs this process is running now; used to hand them back on shutdown (releaseJobs) */
  active?: Set<string>;
  /** checked between jobs: true stops claiming new ones */
  stopping?: () => boolean;
  log?: (msg: string, meta?: Record<string, unknown>) => void;
};

export type ReviewLine = InvoiceDraft["lines"][number] & {
  candidates: ProductCandidate[];
  productId: string | null;
  unitsPerUnit: number;
  unitsKnown: boolean;
  include: boolean;
};
export type ReviewDraft = Omit<InvoiceDraft, "lines"> & { lines: ReviewLine[]; provider: string; ocrConfidence: number };

type ClaimedJob = { id: string; store_id: string | null; type: string; aggregate_id: string; attempts: number; max_attempts: number; created_at: Date };

export async function claimJob(db: Db, types: string[] = [OCR_JOB]): Promise<ClaimedJob | null> {
  const STALE_MS = ocrStaleMs();
  const rows = await db.$queryRaw<ClaimedJob[]>`
    UPDATE outbox_jobs SET status = 'RUNNING', attempts = attempts + 1, locked_at = now(), updated_at = now()
     WHERE id = (
       SELECT id FROM outbox_jobs
        WHERE type = ANY(${types}::text[])
          AND attempts < max_attempts
          AND ((status = 'PENDING' AND due_at <= now())
               OR (status = 'RUNNING' AND locked_at < now() - (${STALE_MS} * interval '1 millisecond')))
        ORDER BY due_at
        FOR UPDATE SKIP LOCKED
        LIMIT 1)
    RETURNING id, store_id, type, aggregate_id, attempts, max_attempts, created_at`;
  return rows[0] ?? null;
}

/**
 * Graceful shutdown: hands claimed jobs back so another worker starts them at once instead of after the stale
 * window. The attempt is given back too, because the job did not fail. Works for OCR and forecast jobs.
 */
export async function releaseJobs(db: Db, ids: Iterable<string>): Promise<number> {
  const list = [...ids];
  if (list.length === 0) return 0;
  return db.$executeRaw`
    UPDATE outbox_jobs SET status = 'PENDING', locked_at = NULL, attempts = GREATEST(attempts - 1, 0), due_at = now(), updated_at = now()
     WHERE id = ANY(${list}::uuid[]) AND status = 'RUNNING'`;
}

/**
 * A job whose attempts are used up can never be claimed again (for example, a file that makes the process run out
 * of memory every time). Without this its document would stay "being read" forever.
 */
export async function failExhaustedOcr(db: Db): Promise<number> {
  const STALE_MS = ocrStaleMs();
  const rows = await db.$queryRaw<{ id: string; aggregate_id: string }[]>`
    SELECT id, aggregate_id FROM outbox_jobs
     WHERE type = ${OCR_JOB} AND attempts >= max_attempts
       AND (status = 'PENDING' OR (status = 'RUNNING' AND locked_at < now() - (${STALE_MS} * interval '1 millisecond')))`;
  for (const r of rows) {
    await db.$transaction([
      db.outboxJob.update({ where: { id: r.id }, data: { status: "FAILED", lockedAt: null, lastError: "ATTEMPTS_EXHAUSTED" } }),
      db.document.updateMany({ where: { id: r.aggregate_id, status: { in: ["QUEUED", "PROCESSING"] } }, data: { status: "FAILED", lastError: "ATTEMPTS_EXHAUSTED", version: { increment: 1 } } }),
    ]);
  }
  return rows.length;
}

/** Claims and runs one job. Returns what happened, for loops and tests. */
export async function runOneJob(deps: JobDeps): Promise<"idle" | "done" | "retry" | "failed" | "skipped"> {
  const job = await claimJob(deps.db);
  if (!job) return "idle";
  deps.active?.add(job.id);
  try {
    return await runClaimed(deps, job);
  } finally {
    deps.active?.delete(job.id);
  }
}

async function runClaimed(deps: JobDeps, job: ClaimedJob): Promise<"done" | "retry" | "failed" | "skipped"> {
  const { db } = deps;
  const doc = await db.document.findUnique({ where: { id: job.aggregate_id } });
  if (!doc || !(doc.status === "QUEUED" || doc.status === "PROCESSING")) {
    await db.outboxJob.update({ where: { id: job.id }, data: { status: "DONE", lockedAt: null } });
    return "skipped";
  }
  const started = await db.document.updateMany({ where: { id: doc.id, status: { in: ["QUEUED", "PROCESSING"] } }, data: { status: "PROCESSING", version: { increment: 1 } } });
  if (started.count === 0) {
    await db.outboxJob.update({ where: { id: job.id }, data: { status: "DONE", lockedAt: null } });
    return "skipped";
  }

  try {
    const bytes = await deps.storage.get(doc.objectKey);
    if (createHash("sha256").update(bytes).digest("hex") !== doc.sha256) throw new ExtractionError("ENGINE_FAILED", false, "Stored file does not match its hash");
    const provider = deps.providers.find((p) => p.supports(doc.contentType as AcceptedType));
    if (!provider) throw new ExtractionError("UNSUPPORTED", false, `No provider for ${doc.contentType}`);
    const out = await provider.extract(bytes, doc.contentType as AcceptedType);
    const store = await db.store.findUniqueOrThrow({ where: { id: doc.storeId }, select: { country: true, currency: true } });
    // the store's usual currency only matters when the document names none; a person confirms it either way
    const draft = parseInvoiceText(out.lines, { defaultCurrency: isCurrencyCode(store.currency) ? store.currency : undefined, monthFirst: store.country === "US" });

    const products = await db.product.findMany({
      where: { storeId: doc.storeId, active: true },
      select: { id: true, name: true, sku: true, barcode: true, baseUnit: true, packSize: true },
    });
    const byId = new Map<string, MatchableProduct>(products.map((p) => [p.id, p]));
    const review: ReviewDraft = {
      ...draft,
      provider: out.provider,
      ocrConfidence: out.meanConfidence,
      lines: draft.lines.map((l) => {
        const candidates = matchProducts(l.rawName, products);
        const productId = pickSuggested(candidates);
        const unit = productId ? suggestUnitsPerUnit(l.unit, byId.get(productId)!) : { units: 1, known: false };
        return { ...l, candidates, productId, unitsPerUnit: unit.units, unitsKnown: unit.known, include: true };
      }),
    };

    const written = await db.$transaction(async (tx) => {
      // the person may have discarded the document while OCR ran: then write nothing
      const moved = await tx.document.updateMany({
        where: { id: doc.id, status: "PROCESSING" },
        data: { status: "NEEDS_REVIEW", lastError: null, version: { increment: 1 } },
      });
      if (moved.count === 0) {
        await tx.outboxJob.update({ where: { id: job.id }, data: { status: "DONE", lockedAt: null } });
        return false;
      }
      await tx.extractionDraft.create({
        data: {
          storeId: doc.storeId,
          documentId: doc.id,
          provider: out.provider,
          rawJson: { provider: out.provider, pageCount: out.pageCount, meanConfidence: out.meanConfidence, lines: out.lines } as Prisma.InputJsonValue,
          validatedJson: review as unknown as Prisma.InputJsonValue,
          confidence: new Prisma.Decimal(draft.confidence),
          errors: draft.warnings,
        },
      });
      await tx.outboxJob.update({ where: { id: job.id }, data: { status: "DONE", lockedAt: null, lastError: null } });
      return true;
    });
    if (!written) return "skipped";
    deps.log?.("ocr.done", { documentId: doc.id, lines: review.lines.length, confidence: draft.confidence });
    return "done";
  } catch (err) {
    if (err instanceof StorageError && err.retryable && Date.now() - job.created_at.getTime() < STORAGE_DEFER_MAX_AGE_MS) {
      // the file store is unreachable: nothing is wrong with the document, so no attempt is used up
      await db.$transaction([
        db.outboxJob.update({ where: { id: job.id }, data: { status: "PENDING", lockedAt: null, lastError: "STORAGE_UNAVAILABLE", attempts: { decrement: 1 }, dueAt: new Date(Date.now() + STORAGE_DEFER_MS) } }),
        db.document.updateMany({ where: { id: doc.id, status: "PROCESSING" }, data: { status: "QUEUED", lastError: "STORAGE_UNAVAILABLE", version: { increment: 1 } } }),
      ]);
      deps.log?.("ocr.deferred", { documentId: doc.id, code: "STORAGE_UNAVAILABLE", detail: err.message });
      return "retry";
    }
    const e = err instanceof StorageError ? new ExtractionError(err.code === "NOT_FOUND" ? "FILE_MISSING" : "STORAGE_UNAVAILABLE", false, err.message) : err instanceof ExtractionError ? err : new ExtractionError("ENGINE_FAILED", true, String((err as Error)?.message ?? err));
    const final = !e.retryable || job.attempts >= job.max_attempts;
    const code = e.code;
    await db.$transaction([
      db.outboxJob.update({
        where: { id: job.id },
        data: final
          ? { status: "FAILED", lockedAt: null, lastError: code }
          : { status: "PENDING", lockedAt: null, lastError: code, dueAt: new Date(Date.now() + BACKOFF_MS[Math.min(job.attempts - 1, BACKOFF_MS.length - 1)]!) },
      }),
      db.document.updateMany({ where: { id: doc.id, status: "PROCESSING" }, data: { status: final ? "FAILED" : "QUEUED", lastError: code, version: { increment: 1 } } }),
    ]);
    deps.log?.("ocr.error", { documentId: doc.id, code, attempt: job.attempts, final, detail: e.message.slice(0, 200) });
    return final ? "failed" : "retry";
  }
}

/** Runs jobs until none is due (or `max` reached). */
export async function drainJobs(deps: JobDeps, max = 50) {
  const results: string[] = [];
  for (let i = 0; i < max && !deps.stopping?.(); i++) {
    const r = await runOneJob(deps);
    if (r === "idle") break;
    results.push(r);
  }
  return results;
}
