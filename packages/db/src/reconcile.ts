import { createHash } from "node:crypto";
import type { Db } from "./index";
import type { Prisma } from "./generated/prisma/client";

/**
 * Scheduled stock check (spec 3.1.5): once per store and local day, every product's stock figure is compared with the
 * sum of its ledger lines. It runs in the PostgreSQL outbox like OCR and forecasts (ADR-002).
 *
 * It only reports. Stock and ledger are never changed here: a difference means a bug or a write from outside the app,
 * and either figure could be the wrong one, so a person has to look.
 */
export const RECONCILE_JOB = "STOCK_RECONCILE";
const DEFAULT_STALE_MS = 10 * 60_000;
const BACKOFF_MS = [15_000, 60_000, 300_000];
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/** A RUNNING claim older than this is taken over. RECONCILE_JOB_STALE_MS (minimum 1000) is for the reliability tests. */
export function reconcileStaleMs(): number {
  const v = Number(process.env.RECONCILE_JOB_STALE_MS);
  return Number.isFinite(v) && v >= 1000 ? v : DEFAULT_STALE_MS;
}

export type StockDifference = { product_id: string; on_hand: bigint; ledger_sum: bigint };

/**
 * Products of one store whose figures differ. ONE statement on purpose: PostgreSQL gives a statement a single view of
 * the database, and a movement writes its ledger line and the stock figure in one transaction. So a sale committed
 * while this runs is seen in both figures or in neither, and can never look like a difference.
 * FULL JOIN: a ledger without a stock figure is a difference too.
 */
export function stockDifferences(db: Db | Prisma.TransactionClient, storeId: string): Promise<StockDifference[]> {
  return db.$queryRaw<StockDifference[]>`
    SELECT product_id, COALESCE(b.on_hand, 0)::bigint AS on_hand, COALESCE(l.total, 0)::bigint AS ledger_sum
      FROM (SELECT product_id, on_hand FROM inventory_balances WHERE store_id = ${storeId}::uuid) b
      FULL JOIN (SELECT product_id, SUM(delta) AS total FROM inventory_movements WHERE store_id = ${storeId}::uuid GROUP BY product_id) l USING (product_id)
     WHERE COALESCE(b.on_hand, 0) <> COALESCE(l.total, 0)
     ORDER BY product_id`;
}

/** Adds today's job for every store that does not have one. Any number of workers may call it: the key is unique. */
export async function scheduleReconcile(db: Db): Promise<{ scheduled: number }> {
  // a job whose attempts are used up can never be claimed again (the worker kept dying): say so instead of waiting
  await db.$executeRaw`
    UPDATE outbox_jobs SET status = 'FAILED', locked_at = NULL, last_error = 'ATTEMPTS_EXHAUSTED', updated_at = now()
     WHERE type = ${RECONCILE_JOB} AND attempts >= max_attempts
       AND (status = 'PENDING' OR (status = 'RUNNING' AND locked_at < now() - (${reconcileStaleMs()} * interval '1 millisecond')))`;
  const scheduled = await db.$executeRaw`
    INSERT INTO outbox_jobs (id, store_id, type, aggregate_id, dedupe_key, updated_at)
    SELECT gen_random_uuid(), s.id, ${RECONCILE_JOB}, s.id, 'reconcile:' || s.id || ':' || to_char(now() AT TIME ZONE s.timezone, 'YYYY-MM-DD'), now()
      FROM stores s
    ON CONFLICT (dedupe_key) DO NOTHING`;
  return { scheduled };
}

type Claimed = { id: string; store_id: string; attempts: number; max_attempts: number };

async function claim(db: Db): Promise<Claimed | null> {
  const rows = await db.$queryRaw<Claimed[]>`
    UPDATE outbox_jobs SET status = 'RUNNING', attempts = attempts + 1, locked_at = now(), updated_at = now()
     WHERE id = (
       SELECT id FROM outbox_jobs
        WHERE type = ${RECONCILE_JOB} AND store_id IS NOT NULL AND attempts < max_attempts
          AND ((status = 'PENDING' AND due_at <= now())
               OR (status = 'RUNNING' AND locked_at < now() - (${reconcileStaleMs()} * interval '1 millisecond')))
        ORDER BY due_at
        FOR UPDATE SKIP LOCKED
        LIMIT 1)
    RETURNING id, store_id, attempts, max_attempts`;
  return rows[0] ?? null;
}

export type ReconcileDeps = {
  db: Db;
  log?: (msg: string, meta?: Record<string, unknown>) => void;
  active?: Set<string>;
  stopping?: () => boolean;
  /** test hook: runs after the claim, before the check */
  beforeCheck?: () => Promise<void>;
};
export type ReconcileOutcome = "idle" | "done" | "retry" | "failed" | "skipped";

export async function runOneReconcileJob(deps: ReconcileDeps): Promise<ReconcileOutcome> {
  const job = await claim(deps.db);
  if (!job) return "idle";
  deps.active?.add(job.id);
  try {
    await deps.beforeCheck?.();
    const r = await check(deps.db, job);
    if (!r) {
      deps.log?.("reconcile.superseded", { storeId: job.store_id });
      return "skipped";
    }
    deps.log?.(r.found > 0 ? "reconcile.mismatch" : "reconcile.done", { storeId: job.store_id, ...r });
    return "done";
  } catch (err) {
    const again = job.attempts < job.max_attempts;
    // only while the claim is still ours: another worker may have taken the job over
    await deps.db.$executeRaw`
      UPDATE outbox_jobs SET status = ${again ? "PENDING" : "FAILED"}::"JobStatus", locked_at = NULL, last_error = 'CHECK_FAILED', updated_at = now(),
             due_at = now() + (${BACKOFF_MS[Math.min(job.attempts - 1, BACKOFF_MS.length - 1)]!} * interval '1 millisecond')
       WHERE id = ${job.id}::uuid AND status = 'RUNNING' AND attempts = ${job.attempts}`;
    deps.log?.(again ? "reconcile.retry" : "reconcile.failed", { storeId: job.store_id, detail: String((err as Error)?.message ?? err).slice(0, 200) });
    return again ? "retry" : "failed";
  } finally {
    deps.active?.delete(job.id);
  }
}

/**
 * Findings, audit lines and "job done" are one transaction: a worker that dies half way leaves nothing behind, and the
 * next one starts over. The job row is locked first, and a claim that was taken over in the meantime writes nothing.
 */
function check(db: Db, job: Claimed): Promise<{ found: number; opened: number; closed: number } | null> {
  return db.$transaction(
    async (tx) => {
      const mine = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM outbox_jobs WHERE id = ${job.id}::uuid AND status = 'RUNNING' AND attempts = ${job.attempts} FOR UPDATE`;
      if (mine.length === 0) return null;
      const storeId = job.store_id;
      const now = await stockDifferences(tx, storeId);
      const open = new Map((await tx.stockMismatch.findMany({ where: { storeId, resolvedAt: null } })).map((m) => [m.productId, m]));
      const audit: Prisma.AuditEventCreateManyInput[] = [];
      const event = (action: string, productId: string, text: string) =>
        audit.push({ storeId, actorType: "SYSTEM", action, resource: "product", resourceId: productId, afterHash: sha(text) });

      let opened = 0;
      for (const d of now) {
        const known = open.get(d.product_id);
        open.delete(d.product_id);
        if (known) {
          await tx.stockMismatch.update({ where: { id: known.id }, data: { onHand: d.on_hand, ledgerSum: d.ledger_sum, lastSeenAt: new Date() } });
          if (known.onHand === d.on_hand && known.ledgerSum === d.ledger_sum) continue; // told once, not every day
        } else {
          await tx.stockMismatch.create({ data: { storeId, productId: d.product_id, onHand: d.on_hand, ledgerSum: d.ledger_sum } });
          opened += 1;
        }
        event("inventory.mismatch_found", d.product_id, `${d.on_hand}:${d.ledger_sum}`);
      }
      // what is left was open and is equal now
      for (const m of open.values()) {
        await tx.stockMismatch.update({ where: { id: m.id }, data: { resolvedAt: new Date() } });
        event("inventory.mismatch_cleared", m.productId, `${m.onHand}:${m.ledgerSum}`);
      }
      // createMany: no RETURNING, so the worker role can add to the audit log without being able to read it
      if (audit.length > 0) await tx.auditEvent.createMany({ data: audit });
      await tx.outboxJob.updateMany({ where: { id: job.id }, data: { status: "DONE", lockedAt: null, lastError: null } });
      return { found: now.length, opened, closed: open.size };
    },
    { timeout: 120_000, maxWait: 10_000 },
  );
}

export async function drainReconcileJobs(deps: ReconcileDeps, max = 20): Promise<ReconcileOutcome[]> {
  const results: ReconcileOutcome[] = [];
  for (let i = 0; i < max && !deps.stopping?.(); i++) {
    const r = await runOneReconcileJob(deps);
    if (r === "idle") break;
    results.push(r);
  }
  return results;
}
