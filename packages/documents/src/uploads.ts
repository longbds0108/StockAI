import type { Db, Prisma } from "@stockai/db";
import type { StorageProvider } from "./storage-types";

/**
 * Upload records (ADR-004). Object storage and PostgreSQL cannot share a transaction, so every object is announced in
 * `storage_uploads` BEFORE it is written:
 *   PENDING → (object written) → COMMITTED, in the same transaction as the document row that owns it.
 * If that transaction fails, or the process dies, the row stays PENDING and sweepUploads() deletes the object after
 * expires_at. PENDING → COMMITTED and PENDING → DELETING are both conditional updates, so exactly one of them wins:
 * an object that a document refers to is never deleted.
 */
type Tx = Prisma.TransactionClient;
export const UPLOAD_TTL_MS = 30 * 60 * 1000;

/** Call inside the transaction that creates the document. False: the record expired or was used already. */
export async function commitUpload(tx: Tx, uploadId: string): Promise<boolean> {
  const { count } = await tx.storageUpload.updateMany({ where: { id: uploadId, status: "PENDING" }, data: { status: "COMMITTED", completedAt: new Date() } });
  return count === 1;
}

type SweepRow = { id: string; object_key: string; staging_key: string | null; status: string };

async function finishRow(db: Db, storage: StorageProvider, row: SweepRow) {
  if (row.status === "COMMITTED") {
    // the verified copy is in use; only the browser's staging copy is left over
    if (row.staging_key) await storage.delete(row.staging_key);
    await db.storageUpload.update({ where: { id: row.id }, data: { stagingKey: null } });
    return;
  }
  // belt and braces: never delete a file a document points at
  const owner = await db.document.findUnique({ where: { objectKey: row.object_key }, select: { id: true } });
  if (owner) {
    await db.storageUpload.update({ where: { id: row.id }, data: { status: "COMMITTED", completedAt: new Date() } });
    return;
  }
  if (row.staging_key) await storage.delete(row.staging_key);
  await storage.delete(row.object_key);
  await db.storageUpload.update({ where: { id: row.id }, data: { status: "DELETED", completedAt: new Date() } });
}

/** Immediate cleanup after a failed or rejected upload. Best effort: whatever fails here is swept later. */
export async function abandonUpload(db: Db, storage: StorageProvider, uploadId: string): Promise<void> {
  const rows = await db.$queryRaw<SweepRow[]>`
    UPDATE storage_uploads SET status = 'DELETING' WHERE id = ${uploadId}::uuid AND status = 'PENDING'
    RETURNING id, object_key, staging_key, status`;
  if (rows[0]) await finishRow(db, storage, rows[0]);
}

/** Deletes objects whose upload never completed. Safe to run in several processes at once. */
export async function sweepUploads(db: Db, storage: StorageProvider, limit = 50): Promise<{ swept: number; failed: number }> {
  const rows = await db.$queryRaw<SweepRow[]>`
    UPDATE storage_uploads SET status = CASE WHEN status = 'COMMITTED' THEN status ELSE 'DELETING' END,
           expires_at = now() + interval '5 minutes'
     WHERE id IN (
       SELECT id FROM storage_uploads
        WHERE expires_at < now() AND (status IN ('PENDING', 'DELETING') OR (status = 'COMMITTED' AND staging_key IS NOT NULL))
        ORDER BY expires_at LIMIT ${limit} FOR UPDATE SKIP LOCKED)
    RETURNING id, object_key, staging_key, status`;
  let failed = 0;
  for (const r of rows) {
    // a failure leaves the row DELETING; it is due again in 5 minutes
    await finishRow(db, storage, r).catch(() => void (failed += 1));
  }
  return { swept: rows.length - failed, failed };
}
