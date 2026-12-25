import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { DeleteObjectCommand, GetObjectCommand, HeadBucketCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { assertKey, isStagingKey, MAX_SIGNED_SECONDS, StorageError, type ObjectInfo, type SignedUpload, type StorageProvider } from "./storage-types";

export type R2Config = { endpoint: string; bucket: string; region?: string; accessKeyId: string; secretAccessKey: string; timeoutMs?: number };

type SdkError = { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } };
const statusOf = (e: unknown) => (e as SdkError)?.$metadata?.httpStatusCode;

function mapError(op: string, e: unknown): StorageError {
  if (e instanceof StorageError) return e;
  const status = statusOf(e);
  const name = String((e as SdkError)?.name ?? "Error").replace(/[^A-Za-z0-9]/g, "").slice(0, 60);
  if (status === 404 || name === "NoSuchKey" || name === "NotFound") return new StorageError("NOT_FOUND", `${op}: object not found`);
  // 401/403 (bad or expired credentials) is reported as unavailable: jobs wait and resume once an operator fixes it
  return new StorageError("UNAVAILABLE", `${op} failed (${name}${status ? ` ${status}` : ""})`);
}

/**
 * Cloudflare R2 through its S3-compatible API (also used against other S3 servers in tests).
 * Integrity: Content-MD5 lets the server reject bytes damaged in transit; the SHA-256 is kept as object metadata and
 * is compared with the database on every read by the callers.
 */
export class R2StorageProvider implements StorageProvider {
  readonly driver = "r2" as const;
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(cfg: R2Config, client?: S3Client) {
    this.bucket = cfg.bucket;
    this.client = client ?? new S3Client({
      region: cfg.region ?? "auto",
      endpoint: cfg.endpoint,
      forcePathStyle: true,
      credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
      // R2 does not implement the CRC trailers newer SDK versions add to every request by default
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
      maxAttempts: 3,
      requestHandler: { connectionTimeout: 5_000, requestTimeout: cfg.timeoutMs ?? 20_000, throwOnRequestTimeout: true },
    });
  }

  async put(key: string, bytes: Uint8Array, opts: { contentType?: string } = {}) {
    assertKey(key);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: bytes,
          ContentLength: bytes.byteLength,
          ContentMD5: createHash("md5").update(bytes).digest("base64"),
          ContentType: opts.contentType ?? "application/octet-stream",
          CacheControl: "private, no-store",
          Metadata: { sha256 },
          IfNoneMatch: "*",
        }),
      );
    } catch (e) {
      // the key exists. After a lost response our own first attempt may have stored it: same content is a success.
      if (statusOf(e) === 412 || statusOf(e) === 409) {
        const there = await this.head(key);
        if (there && there.sha256 === sha256 && there.size === bytes.byteLength) return;
        throw new StorageError("CONFLICT", "put: a different object already uses this key");
      }
      throw mapError("put", e);
    }
  }

  async getStream(key: string): Promise<Readable> {
    assertKey(key);
    try {
      const r = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      return r.Body as Readable;
    } catch (e) {
      throw mapError("get", e);
    }
  }

  async get(key: string, opts: { maxBytes?: number } = {}): Promise<Buffer> {
    const body = await this.getStream(key);
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      for await (const c of body) {
        size += (c as Buffer).length;
        if (opts.maxBytes !== undefined && size > opts.maxBytes) {
          body.destroy();
          throw new StorageError("TOO_LARGE", "get: object is larger than allowed");
        }
        chunks.push(c as Buffer);
      }
    } catch (e) {
      throw mapError("get", e);
    }
    return Buffer.concat(chunks);
  }

  async head(key: string): Promise<ObjectInfo | null> {
    assertKey(key);
    try {
      const r = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return { size: r.ContentLength ?? 0, sha256: r.Metadata?.sha256 ?? null };
    } catch (e) {
      const m = mapError("head", e);
      if (m.code === "NOT_FOUND") return null;
      throw m;
    }
  }

  async delete(key: string) {
    assertKey(key);
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
    } catch (e) {
      const m = mapError("delete", e);
      if (m.code !== "NOT_FOUND") throw m;
    }
  }

  async ping() {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch (e) {
      throw new StorageError("UNAVAILABLE", mapError("ping", e).message);
    }
  }

  /** A URL that accepts exactly one size and type, for a staging key only, for a few minutes. */
  async signedUpload(key: string, opts: { size: number; contentType: string; expiresSeconds: number }): Promise<SignedUpload> {
    assertKey(key);
    if (!isStagingKey(key)) throw new StorageError("CONFIG", "Only staging keys can be uploaded directly");
    if (!Number.isInteger(opts.size) || opts.size < 1) throw new StorageError("CONFIG", "Invalid upload size");
    const expiresIn = Math.min(Math.max(Math.floor(opts.expiresSeconds), 1), MAX_SIGNED_SECONDS);
    const url = await getSignedUrl(
      this.client,
      new PutObjectCommand({ Bucket: this.bucket, Key: key, ContentLength: opts.size, ContentType: opts.contentType, IfNoneMatch: "*" }),
      // sign these headers: storage refuses a body of another size or type, and a second upload to the same key
      { expiresIn, signableHeaders: new Set(["host", "content-length", "content-type", "if-none-match"]), unhoistableHeaders: new Set(["if-none-match"]) },
    );
    return {
      url,
      method: "PUT",
      // content-length is set by the browser itself and cannot be set from script
      headers: { "content-type": opts.contentType, "if-none-match": "*" },
      expiresAt: new Date(Date.now() + expiresIn * 1000),
    };
  }
}
