import { randomUUID } from "node:crypto";
import type { Readable } from "node:stream";

/**
 * Private object storage (ADR-004). Two key shapes, both built only from server-made UUIDs, so a key can never
 * escape the root or name another store's folder by accident:
 *  - `<storeId>/<uuid>`          a verified file. Written once, never overwritten.
 *  - `uploads/<storeId>/<uuid>`  bytes a browser sent straight to storage, not verified yet. Short-lived.
 * Objects are never public. The app reads them after a store-scoped permission check and streams them out.
 */
export type StorageErrorCode = "NOT_FOUND" | "UNAVAILABLE" | "CONFLICT" | "TOO_LARGE" | "CHECKSUM" | "CONFIG";

/** Message holds the operation and an error class only: no URL, key secret, or response body. */
export class StorageError extends Error {
  constructor(
    readonly code: StorageErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "StorageError";
  }
  /** worth trying again later without any change */
  get retryable() {
    return this.code === "UNAVAILABLE";
  }
}

export type ObjectInfo = { size: number; sha256: string | null };
export type SignedUpload = { url: string; method: "PUT"; headers: Record<string, string>; expiresAt: Date };

export interface StorageProvider {
  readonly driver: "local" | "r2";
  /**
   * Stores bytes under a new key. Never replaces different content: repeating the same put succeeds,
   * a different body under an existing key fails with CONFLICT.
   */
  put(key: string, bytes: Uint8Array, opts?: { contentType?: string }): Promise<void>;
  /** Whole object. With `maxBytes`, fails with TOO_LARGE before reading more than that. */
  get(key: string, opts?: { maxBytes?: number }): Promise<Buffer>;
  getStream(key: string): Promise<Readable>;
  /** null when the object does not exist */
  head(key: string): Promise<ObjectInfo | null>;
  /** Deleting a missing object is not an error. */
  delete(key: string): Promise<void>;
  /** Cheap reachability and permission check for health endpoints. */
  ping(): Promise<void>;
  /** Only for providers a browser can reach. Staging keys only, exact size, at most MAX_SIGNED_SECONDS. */
  signedUpload?(key: string, opts: { size: number; contentType: string; expiresSeconds: number }): Promise<SignedUpload>;
}

/** kept for existing imports */
export type DocumentStorage = StorageProvider;

/** A signed URL works for anyone who has it, so it lives minutes, not hours. Enforced in the provider. */
export const MAX_SIGNED_SECONDS = 300;

const U = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const FINAL_RE = new RegExp(`^${U}/${U}$`);
const STAGING_RE = new RegExp(`^uploads/${U}/${U}$`);

export function newObjectKey(storeId: string): string {
  const key = `${storeId.toLowerCase()}/${randomUUID()}`;
  assertKey(key);
  return key;
}

export function newStagingKey(storeId: string): string {
  const key = `uploads/${storeId.toLowerCase()}/${randomUUID()}`;
  assertKey(key);
  return key;
}

export function assertKey(key: string) {
  if (!FINAL_RE.test(key) && !STAGING_RE.test(key)) throw new StorageError("CONFIG", "Invalid storage key");
}

export const isStagingKey = (key: string) => STAGING_RE.test(key);
