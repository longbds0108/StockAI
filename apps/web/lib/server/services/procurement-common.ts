import { AppError } from "@stockai/shared";
import type { Prisma } from "@stockai/db";
import { getDb } from "../db";

export type Tx = Prisma.TransactionClient;

/**
 * Serialises procurement writes for one store (approval, order creation, receipts use row locks).
 * Plain `pg_advisory_xact_lock` is a blocking wait inside the transaction: every waiter keeps a pool connection
 * while it waits, so a burst exhausts the pool and Prisma fails with P2028 (contention experiment, ADR-003).
 * Lock-free waiting instead: each attempt opens a short transaction, try-locks, and if the lock is held it
 * rolls back at once (connection released) and sleeps outside any transaction before retrying.
 */
export const STORE_LOCK_WAIT_MS = 4000;
class StoreLockBusy extends Error {}

export async function withStoreLock<T>(
  storeId: string,
  work: (tx: Tx) => Promise<T>,
  opts: { waitMs?: number } = {},
): Promise<T> {
  const deadline = Date.now() + (opts.waitMs ?? STORE_LOCK_WAIT_MS);
  for (let attempt = 1; ; attempt++) {
    try {
      // Prisma's default wait and timeout: the lock is never waited for inside the transaction, so the defaults hold
      return await getDb().$transaction(async (tx) => {
        const rows = await tx.$queryRaw<{ ok: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext(${storeId})) AS ok`;
        if (rows[0]?.ok !== true) throw new StoreLockBusy();
        return work(tx);
      });
    } catch (err) {
      if (!(err instanceof StoreLockBusy)) throw err;
      if (Date.now() >= deadline) {
        throw new AppError("BUSY", "The store is busy with other updates. Try again in a moment.", { retryAfterSeconds: 2 });
      }
      // jittered backoff, capped; no transaction and no connection held while sleeping
      await new Promise((r) => setTimeout(r, 5 + Math.floor(Math.random() * Math.min(attempt, 8) * 6)));
    }
  }
}

/**
 * Before the first write of every transaction that changes stock, sales or the product list. Triggers count those changes in
 * the store row, so each of these transactions locks it sooner or later. Taken late, two of them could hold what the
 * other needs (a day's sales: store row, then stock; a movement: stock, then store row) and PostgreSQL ended one with
 * "deadlock detected". Order: store lock → store row → everything else → forecast queue lock.
 */
export async function lockStoreRow(tx: Tx, storeId: string): Promise<void> {
  await tx.$executeRaw`SELECT id FROM stores WHERE id = ${storeId}::uuid FOR NO KEY UPDATE`;
}

export async function requireSupplierRow(tx: Tx, storeId: string, supplierId: string) {
  const s = await tx.supplier.findFirst({ where: { id: supplierId, storeId } });
  if (!s) throw new AppError("NOT_FOUND", "Supplier not found");
  return s;
}

export async function requireProductIds(tx: Tx, storeId: string, productIds: string[]) {
  const unique = [...new Set(productIds)];
  const found = await tx.product.findMany({ where: { storeId, id: { in: unique } }, select: { id: true, name: true, baseUnit: true, active: true } });
  if (found.length !== unique.length) throw new AppError("VALIDATION_FAILED", "Unknown product", [{ path: "lines.productId", message: "Unknown product" }]);
  return new Map(found.map((p) => [p.id, p]));
}

/** Calendar arithmetic on YYYY-MM-DD strings (UTC, no time zone involved). */
export function addDaysYmd(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export const ymdOf = (d: Date) => d.toISOString().slice(0, 10);
