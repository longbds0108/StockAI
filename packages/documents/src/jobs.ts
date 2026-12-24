import { createHash } from "node:crypto";
import { matchProducts, parseInvoiceText, pickSuggested, suggestUnitsPerUnit, type InvoiceDraft, type MatchableProduct, type ProductCandidate } from "@stockai/domain";
import { Prisma, type Db } from "@stockai/db";
import { ExtractionError, type ExtractionProvider } from "./extract";
import type { AcceptedType } from "./sniff";
import type { DocumentStorage } from "./storage";

/**
 * Outbox worker for OCR (spec §2/§4). Jobs are claimed with FOR UPDATE SKIP LOCKED, so several
 * workers never run the same job; a job stuck RUNNING longer than STALE_MS is claimable again.
 * The job only writes a draft and the document status: it never writes stock.
 */
export const OCR_JOB = "OCR_EXTRACT";
const STALE_MS = 10 * 60 * 1000;
const BACKOFF_MS = [15_000, 60_000, 300_000];

type Tx = Prisma.TransactionClient;
export type JobDeps = {
  db: Db;
  storage: DocumentStorage;
  providers: ExtractionProvider[];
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

/** Queue OCR for a document in the caller's transaction. `attempt` makes a manual retry a new job. */
export async function enqueueOcr(tx: Tx, input: { storeId: string; documentId: string; attempt: number }) {
  await tx.outboxJob.create({
    data: { storeId: input.storeId, type: OCR_JOB, aggregateId: input.documentId, dedupeKey: `ocr:${input.documentId}:${input.attempt}`, payload: {} },
  });
}

type ClaimedJob = { id: string; store_id: string | null; type: string; aggregate_id: string; attempts: number; max_attempts: number };

export async function claimJob(db: Db, types: string[] = [OCR_JOB]): Promise<ClaimedJob | null> {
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
    RETURNING id, store_id, type, aggregate_id, attempts, max_attempts`;
  return rows[0] ?? null;
}

/** Claims and runs one job. Returns what happened, for loops and tests. */
export async function runOneJob(deps: JobDeps): Promise<"idle" | "done" | "retry" | "failed" | "skipped"> {
  const job = await claimJob(deps.db);
  if (!job) return "idle";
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
    const draft = parseInvoiceText(out.lines);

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
    const e = err instanceof ExtractionError ? err : new ExtractionError("ENGINE_FAILED", true, String((err as Error)?.message ?? err));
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
  for (let i = 0; i < max; i++) {
    const r = await runOneJob(deps);
    if (r === "idle") break;
    results.push(r);
  }
  return results;
}
