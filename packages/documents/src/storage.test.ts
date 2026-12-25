import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import type { S3Client } from "@aws-sdk/client-s3";
import { describe, expect, it } from "vitest";
import { createStorage, LocalStorageProvider, newObjectKey, newStagingKey, R2StorageProvider, storageConfigProblems } from "./storage";

/**
 * The local driver is tested on a real disk. The R2 driver is tested for the commands it sends and how it maps
 * answers, with a stubbed client: these tests are NOT evidence that it works against Cloudflare R2 (see M3.1.md).
 */
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const CFG = { endpoint: "https://account.r2.cloudflarestorage.com", bucket: "bucket-name", accessKeyId: "AKID-visible", secretAccessKey: "very-secret-value" };
const sdkError = (name: string, status: number) => Object.assign(new Error(`${name} at ${CFG.endpoint}/${CFG.bucket}?X-Amz-Signature=abc`), { name, $metadata: { httpStatusCode: status } });

type Sent = { name: string; input: Record<string, unknown> };
function r2(reply: (cmd: Sent) => unknown) {
  const sent: Sent[] = [];
  const client = {
    send: async (cmd: { constructor: { name: string }; input: Record<string, unknown> }) => {
      const c = { name: cmd.constructor.name, input: cmd.input };
      sent.push(c);
      const r = reply(c);
      if (r instanceof Error) throw r;
      return r;
    },
  } as unknown as S3Client;
  return { s: new R2StorageProvider(CFG, client), sent };
}

describe("local storage", () => {
  const make = async () => new LocalStorageProvider(await mkdtemp(path.join(os.tmpdir(), "stockai-storage-")));

  it("round trip keeps every byte; head reports size and SHA-256; stream gives the same bytes", async () => {
    const s = await make();
    const key = newObjectKey(randomUUID());
    const bytes = randomBytes(300_000);
    await s.put(key, bytes);
    expect(sha(await s.get(key))).toBe(sha(bytes));
    expect(await s.head(key)).toEqual({ size: bytes.length, sha256: sha(bytes) });
    const h = createHash("sha256");
    for await (const c of await s.getStream(key)) h.update(c as Buffer);
    expect(h.digest("hex")).toBe(sha(bytes));
  });

  it("never overwrites, reports a missing object, limits size, deletes quietly", async () => {
    const s = await make();
    const key = newObjectKey(randomUUID());
    await expect(s.get(key)).rejects.toMatchObject({ code: "NOT_FOUND", retryable: false });
    await expect(s.getStream(key)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await s.head(key)).toBeNull();
    await s.put(key, Buffer.from("one"));
    await s.put(key, Buffer.from("one"));
    await expect(s.put(key, Buffer.from("two"))).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await s.get(key)).toString()).toBe("one");
    await expect(s.get(key, { maxBytes: 2 })).rejects.toMatchObject({ code: "TOO_LARGE" });
    await s.delete(key);
    await s.delete(key);
    expect(await s.head(key)).toBeNull();
    await s.ping();
  });
});

describe("R2 driver (stubbed client)", () => {
  const key = newObjectKey(randomUUID());

  it("put sends the exact bytes, type, MD5, SHA-256 metadata and refuses to overwrite", async () => {
    const { s, sent } = r2(() => ({}));
    const body = Buffer.from("invoice");
    await s.put(key, body, { contentType: "image/png" });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      name: "PutObjectCommand",
      input: { Bucket: "bucket-name", Key: key, ContentLength: 7, ContentType: "image/png", IfNoneMatch: "*", ContentMD5: createHash("md5").update(body).digest("base64"), Metadata: { sha256: sha(body) } },
    });
    expect(sent[0]!.input).not.toHaveProperty("ACL");
  });

  it("an existing key with the same content is a success (lost response), other content is a CONFLICT", async () => {
    const body = Buffer.from("same");
    const answer = (meta: string) => (c: Sent) => (c.name === "PutObjectCommand" ? sdkError("PreconditionFailed", 412) : { ContentLength: 4, Metadata: { sha256: meta } });
    await r2(answer(sha(body))).s.put(key, body);
    await expect(r2(answer(sha(Buffer.from("else")))).s.put(key, body)).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("get streams the body and stops at maxBytes", async () => {
    const parts = [randomBytes(1000), randomBytes(1000)];
    const { s } = r2(() => ({ Body: Readable.from(parts) }));
    expect(sha(await s.get(key))).toBe(sha(Buffer.concat(parts)));
    await expect(r2(() => ({ Body: Readable.from(parts) })).s.get(key, { maxBytes: 1500 })).rejects.toMatchObject({ code: "TOO_LARGE" });
  });

  it("maps errors: 404 is NOT_FOUND, outage and bad credentials are retryable, and the text holds no URL or secret", async () => {
    await expect(r2(() => sdkError("NoSuchKey", 404)).s.get(key)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await r2(() => sdkError("NotFound", 404)).s.head(key)).toBeNull();
    await r2(() => sdkError("NotFound", 404)).s.delete(key);
    for (const e of [sdkError("ServiceUnavailable", 503), sdkError("InvalidAccessKeyId", 403), new Error(`connect ECONNREFUSED ${CFG.endpoint}`)]) {
      const err = await r2(() => e).s.get(key).catch((x: Error) => x);
      expect(err).toMatchObject({ code: "UNAVAILABLE", retryable: true });
      expect(String(err)).not.toMatch(/cloudflarestorage|bucket-name|Signature=|very-secret/);
    }
  });

  it("a signed upload is for a staging key, one size, one type, no overwrite, at most 5 minutes", async () => {
    const s = new R2StorageProvider(CFG); // signing is local computation, nothing is sent
    const staging = newStagingKey(randomUUID());
    const u = await s.signedUpload(staging, { size: 6_000_000, contentType: "image/jpeg", expiresSeconds: 86_400 });
    const q = new URL(u.url).searchParams;
    expect(new URL(u.url).pathname).toBe(`/bucket-name/${staging}`);
    expect(q.get("X-Amz-Expires")).toBe("300");
    expect(q.get("X-Amz-SignedHeaders")!.split(";")).toEqual(expect.arrayContaining(["content-length", "content-type", "host", "if-none-match"]));
    expect(u.url).not.toContain("very-secret");
    expect(u.headers).toEqual({ "content-type": "image/jpeg", "if-none-match": "*" });
    await expect(s.signedUpload(key, { size: 1, contentType: "image/png", expiresSeconds: 60 })).rejects.toMatchObject({ code: "CONFIG" });
    await expect(s.signedUpload(staging, { size: 0, contentType: "image/png", expiresSeconds: 60 })).rejects.toMatchObject({ code: "CONFIG" });
  });

  it("keys that are not server-made are refused before any request", async () => {
    const { s, sent } = r2(() => ({}));
    const id = randomUUID();
    for (const bad of ["../etc/passwd", "a/b", `${id}/../${id}`, `/${id}/${id}`, `uploads/${id}`, `${id}/${id}/x`]) {
      await expect(s.put(bad, Buffer.from("x"))).rejects.toMatchObject({ code: "CONFIG" });
      await expect(s.get(bad)).rejects.toMatchObject({ code: "CONFIG" });
      await expect(s.delete(bad)).rejects.toMatchObject({ code: "CONFIG" });
    }
    expect(sent).toHaveLength(0);
  });
});

describe("storage configuration", () => {
  it("names what is missing, never a value; local is the default", () => {
    expect(createStorage({ STORAGE_LOCAL_DIR: os.tmpdir() }).driver).toBe("local");
    expect(storageConfigProblems({ STORAGE_DRIVER: "r2", STORAGE_SECRET_KEY: "hidden-value" }).join(" ")).toMatch(/STORAGE_ENDPOINT.*STORAGE_BUCKET.*STORAGE_ACCESS_KEY/);
    expect(() => createStorage({ STORAGE_DRIVER: "r2", STORAGE_SECRET_KEY: "hidden-value" })).toThrow(/^(?!.*hidden-value).*required/);
    const ok = { STORAGE_DRIVER: "r2", STORAGE_BUCKET: "b", STORAGE_ACCESS_KEY: "a", STORAGE_SECRET_KEY: "s" };
    expect(storageConfigProblems({ ...ok, STORAGE_ENDPOINT: "http://acc.r2.cloudflarestorage.com" })).toEqual(["STORAGE_ENDPOINT must be https"]);
    expect(storageConfigProblems({ ...ok, STORAGE_ENDPOINT: "https://acc.r2.cloudflarestorage.com/bucket" })[0]).toMatch(/path or the bucket/);
    expect(storageConfigProblems({ ...ok, STORAGE_ENDPOINT: "https://acc.r2.cloudflarestorage.com" })).toEqual([]);
    expect(storageConfigProblems({ STORAGE_DRIVER: "minio" })).toHaveLength(1);
  });
});
