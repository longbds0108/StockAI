import { createHash } from "node:crypto";
import type { Db } from "@stockai/db";
import { StorageError, type StorageProvider } from "./storage-types";

/**
 * Copies every document file from one storage to another (local disk → R2, ADR-004). The database is the list of
 * files and of their SHA-256. The source is only read: nothing is ever deleted, and keys stay the same, so switching
 * back is a configuration change. Safe to stop and repeat: files that are already there are verified and skipped.
 */
export type MigrationReport = {
  apply: boolean;
  documents: number;
  bytes: number;
  /** already in the target with the right content */
  present: number;
  copied: number;
  /** dry run: would be copied */
  toCopy: number;
  /** never sample data of the document itself: ids only */
  problems: { documentId: string; problem: "SOURCE_MISSING" | "SOURCE_CORRUPT" | "TARGET_DIFFERENT" | "TARGET_VERIFY_FAILED" | "STORAGE_ERROR" }[];
};

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const orNull = async (p: Promise<Buffer>) =>
  p.catch((e) => {
    if (e instanceof StorageError && e.code === "NOT_FOUND") return null;
    throw e;
  });

export async function migrateStorage(
  db: Db,
  from: StorageProvider,
  to: StorageProvider,
  opts: { apply: boolean; concurrency?: number; onProgress?: (r: MigrationReport) => void },
): Promise<MigrationReport> {
  const report: MigrationReport = { apply: opts.apply, documents: 0, bytes: 0, present: 0, copied: 0, toCopy: 0, problems: [] };
  type Row = { id: string; objectKey: string; sha256: string; contentType: string; sizeBytes: number };

  async function one(d: Row) {
    report.documents += 1;
    report.bytes += d.sizeBytes;
    const problem = (p: MigrationReport["problems"][number]["problem"]) => void report.problems.push({ documentId: d.id, problem: p });
    try {
      // the target is always read back: a size or a header is not proof of content
      const existing = await orNull(to.get(d.objectKey));
      if (existing) return sha256(existing) === d.sha256 ? void (report.present += 1) : problem("TARGET_DIFFERENT");
      const bytes = await orNull(from.get(d.objectKey));
      if (!bytes) return problem("SOURCE_MISSING");
      if (sha256(bytes) !== d.sha256) return problem("SOURCE_CORRUPT");
      if (!opts.apply) return void (report.toCopy += 1);
      await to.put(d.objectKey, bytes, { contentType: d.contentType });
      if (sha256(await to.get(d.objectKey)) !== d.sha256) return problem("TARGET_VERIFY_FAILED");
      report.copied += 1;
    } catch (e) {
      if (!(e instanceof StorageError)) throw e;
      problem("STORAGE_ERROR");
    }
  }

  let cursor: string | undefined;
  for (;;) {
    const rows: Row[] = await db.document.findMany({
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      orderBy: { id: "asc" },
      take: 200,
      select: { id: true, objectKey: true, sha256: true, contentType: true, sizeBytes: true },
    });
    if (rows.length === 0) return report;
    cursor = rows.at(-1)!.id;
    const queue = [...rows];
    await Promise.all(Array.from({ length: opts.concurrency ?? 4 }, async () => { for (let d = queue.shift(); d; d = queue.shift()) await one(d); }));
    opts.onProgress?.(report);
  }
}
