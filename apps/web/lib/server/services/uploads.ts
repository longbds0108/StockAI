import { abandonUpload, createStorage, DOCUMENT_LIMITS, newObjectKey, newStagingKey, UPLOAD_TTL_MS, type StorageProvider } from "@stockai/documents/web";
import { AppError, logEvent, safeErrorMessage } from "@stockai/shared";
import { getDb } from "../db";
import { getEnv } from "../env";
import { hasPermission, isUuid, type StoreAccess } from "../permissions/access";
import { hitRateLimit } from "../rate-limit";

/**
 * Getting files into private storage (ADR-004). Every object has a `storage_uploads` row written first, so a failure
 * between "file stored" and "document saved" leaves a record that the worker uses to delete the file.
 *
 * Two ways in, one way to be accepted:
 *  - multipart through the app (small files, and local development);
 *  - straight to storage with a short-lived signed URL, for files above Vercel's 4.5 MB request limit. Those bytes go
 *    to a staging key. The server then reads them, runs the same checks as for any upload, and writes its own copy
 *    under a new key. The staging URL can therefore never change a file that was accepted.
 */
const g = globalThis as unknown as { __stockaiStorage?: StorageProvider };
export function getStorage(): StorageProvider {
  if (!g.__stockaiStorage) g.__stockaiStorage = createStorage(getEnv());
  return g.__stockaiStorage;
}
export function setStorageForTests(storage: StorageProvider | undefined) {
  g.__stockaiStorage = storage;
}

export type UploadPurpose = "INVOICE" | "EVIDENCE";
const PERMISSION = { INVOICE: "document.upload", EVIDENCE: "order.receive" } as const;
const SIGNED_SECONDS = 300;
const DIRECT_PER_HOUR = 60;
const DIRECT_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];

/** Best effort now; the worker's sweep covers whatever fails here. Never hides the original error. */
export async function discardUpload(uploadId: string) {
  await abandonUpload(getDb(), getStorage(), uploadId).catch((e) => logEvent("warn", "upload.cleanup_deferred", { uploadId, detail: safeErrorMessage(e) }));
}

/**
 * Announces the object, stores verified bytes, then runs `save`, which must create the document and call
 * commitUpload(tx, uploadId) in the same transaction. If `save` fails, the object is removed.
 */
export async function storeVerified<T>(
  access: StoreAccess,
  file: { bytes: Uint8Array; contentType: string; purpose: UploadPurpose; uploadId?: string },
  save: (saved: { objectKey: string; uploadId: string }) => Promise<T>,
): Promise<T> {
  const db = getDb();
  const row = file.uploadId
    ? await db.storageUpload.findUniqueOrThrow({ where: { id: file.uploadId }, select: { id: true, objectKey: true } })
    : await db.storageUpload.create({
        data: { storeId: access.storeId, createdBy: access.userId, purpose: file.purpose, objectKey: newObjectKey(access.storeId), expiresAt: new Date(Date.now() + UPLOAD_TTL_MS) },
        select: { id: true, objectKey: true },
      });
  try {
    await getStorage().put(row.objectKey, file.bytes, { contentType: file.contentType });
    return await save({ objectKey: row.objectKey, uploadId: row.id });
  } catch (err) {
    await discardUpload(row.id);
    throw err;
  }
}

export type DirectUpload = { mode: "multipart" } | { mode: "direct"; uploadId: string; url: string; headers: Record<string, string>; expiresAt: string };

/** Step 1 of a large upload. With local storage the answer is "multipart": use the normal upload route. */
export async function beginDirectUpload(access: StoreAccess, input: { purpose: unknown; size: unknown; contentType: unknown; fileName: unknown }): Promise<DirectUpload> {
  const purpose = input.purpose === "EVIDENCE" || input.purpose === "INVOICE" ? input.purpose : null;
  if (!purpose) throw new AppError("VALIDATION_FAILED", "Unknown upload purpose", [{ path: "purpose", message: "INVOICE or EVIDENCE" }]);
  if (!hasPermission(access, PERMISSION[purpose])) throw new AppError("FORBIDDEN", "You do not have permission for this action");
  const size = Number(input.size);
  if (!Number.isInteger(size) || size < 1) throw new AppError("VALIDATION_FAILED", "Unknown file size", [{ path: "size", message: "Required" }]);
  if (size > DOCUMENT_LIMITS.maxBytes) throw new AppError("FILE_TOO_LARGE", "File is too large", { reason: "TOO_LARGE" });
  // only a hint here: the real type is read from the bytes in step 2
  const contentType = typeof input.contentType === "string" && DIRECT_TYPES.includes(input.contentType) ? input.contentType : null;
  if (!contentType) throw new AppError("UNSUPPORTED_FILE", "The file cannot be used", { reason: "UNSUPPORTED_TYPE" });
  const storage = getStorage();
  if (!storage.signedUpload) return { mode: "multipart" };
  if (await hitRateLimit(`direct-upload:${access.storeId}:${access.userId}`, DIRECT_PER_HOUR, 60 * 60 * 1000)) throw new AppError("RATE_LIMITED", "Too many uploads");

  const stagingKey = newStagingKey(access.storeId);
  const row = await getDb().storageUpload.create({
    data: {
      storeId: access.storeId,
      createdBy: access.userId,
      purpose,
      objectKey: newObjectKey(access.storeId),
      stagingKey,
      fileName: typeof input.fileName === "string" ? input.fileName.slice(0, 200) : null,
      declaredSize: size,
      expiresAt: new Date(Date.now() + UPLOAD_TTL_MS),
    },
    select: { id: true },
  });
  const signed = await storage.signedUpload(stagingKey, { size, contentType, expiresSeconds: SIGNED_SECONDS });
  return { mode: "direct", uploadId: row.id, url: signed.url, headers: signed.headers, expiresAt: signed.expiresAt.toISOString() };
}

/** Step 2: reads the staged bytes back. Only the person who started the upload, in the same store, can finish it. */
export async function takeStagedUpload(access: StoreAccess, uploadId: string): Promise<{ uploadId: string; purpose: UploadPurpose; bytes: Buffer; fileName: string }> {
  if (!isUuid(uploadId)) throw new AppError("NOT_FOUND", "Upload not found");
  const row = await getDb().storageUpload.findFirst({ where: { id: uploadId, storeId: access.storeId, createdBy: access.userId } });
  if (!row) throw new AppError("NOT_FOUND", "Upload not found");
  const purpose = row.purpose as UploadPurpose;
  if (!hasPermission(access, PERMISSION[purpose])) throw new AppError("FORBIDDEN", "You do not have permission for this action");
  if (row.status !== "PENDING" || row.expiresAt.getTime() <= Date.now()) throw new AppError("UPLOAD_EXPIRED", "This upload has expired or was already used");
  // a multipart upload in progress has no staged bytes to finish
  if (!row.stagingKey) throw new AppError("NOT_FOUND", "Upload not found");
  const storage = getStorage();
  const info = await storage.head(row.stagingKey);
  if (!info) throw new AppError("VALIDATION_FAILED", "The file has not arrived yet", { reason: "EMPTY" });
  if (info.size !== row.declaredSize || info.size > DOCUMENT_LIMITS.maxBytes) {
    await discardUpload(row.id);
    throw new AppError("FILE_TOO_LARGE", "File is too large", { reason: "TOO_LARGE" });
  }
  const bytes = await storage.get(row.stagingKey, { maxBytes: DOCUMENT_LIMITS.maxBytes });
  return { uploadId: row.id, purpose, bytes, fileName: row.fileName ?? "" };
}

/** The staging copy is not needed once the file was accepted. A failure here is swept later. */
export async function dropStagingCopy(uploadId: string) {
  const db = getDb();
  try {
    const row = await db.storageUpload.findUnique({ where: { id: uploadId }, select: { stagingKey: true, status: true } });
    if (row?.status !== "COMMITTED" || !row.stagingKey) return;
    await getStorage().delete(row.stagingKey);
    await db.storageUpload.update({ where: { id: uploadId }, data: { stagingKey: null } });
  } catch (e) {
    logEvent("warn", "upload.cleanup_deferred", { uploadId, detail: safeErrorMessage(e) });
  }
}
