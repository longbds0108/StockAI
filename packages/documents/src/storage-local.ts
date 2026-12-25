import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { access, constants, link, mkdir, open, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { assertKey, StorageError, type ObjectInfo, type StorageProvider } from "./storage-types";

const errno = (e: unknown) => (e as { code?: string })?.code;
const wrap = (op: string, e: unknown): never => {
  if (e instanceof StorageError) throw e;
  if (errno(e) === "ENOENT") throw new StorageError("NOT_FOUND", `${op}: object not found`);
  throw new StorageError("UNAVAILABLE", `${op} failed (${errno(e) ?? "error"})`);
};

/** Files under one private folder. Development and tests only: a serverless or container disk is not durable. */
export class LocalStorageProvider implements StorageProvider {
  readonly driver = "local" as const;
  constructor(private readonly root: string) {
    if (!path.isAbsolute(root)) throw new StorageError("CONFIG", "Storage root must be an absolute path");
  }

  private file(key: string) {
    assertKey(key);
    const full = path.resolve(/*turbopackIgnore: true*/ this.root, key);
    if (!full.startsWith(path.resolve(this.root) + path.sep)) throw new StorageError("CONFIG", "Invalid storage key");
    return full;
  }

  async put(key: string, bytes: Uint8Array) {
    const full = this.file(key);
    const tmp = `${full}.${randomUUID()}.tmp`;
    try {
      await mkdir(path.dirname(full), { recursive: true, mode: 0o700 });
      // write, then link into place: a reader never sees half a file, and link() fails if the key exists
      await writeFile(tmp, bytes, { mode: 0o600, flag: "wx" });
      try {
        await link(tmp, full);
      } catch (e) {
        if (errno(e) !== "EEXIST") throw e;
        if (!Buffer.from(bytes).equals(await readFile(full))) throw new StorageError("CONFLICT", "put: a different object already uses this key");
      }
    } catch (e) {
      wrap("put", e);
    } finally {
      await rm(tmp, { force: true }).catch(() => undefined);
    }
  }

  async get(key: string, opts: { maxBytes?: number } = {}) {
    const full = this.file(key);
    try {
      if (opts.maxBytes !== undefined && (await stat(full)).size > opts.maxBytes) throw new StorageError("TOO_LARGE", "get: object is larger than allowed");
      return await readFile(full);
    } catch (e) {
      return wrap("get", e);
    }
  }

  async getStream(key: string) {
    const full = this.file(key);
    // open first so a missing file is an error here, not an event on the stream later
    const fh = await open(full, "r").catch((e) => wrap("get", e));
    await fh.close();
    return createReadStream(full);
  }

  async head(key: string): Promise<ObjectInfo | null> {
    const full = this.file(key);
    try {
      const s = await stat(full);
      const hash = createHash("sha256");
      for await (const chunk of createReadStream(full)) hash.update(chunk as Buffer);
      return { size: s.size, sha256: hash.digest("hex") };
    } catch (e) {
      if (errno(e) === "ENOENT") return null;
      return wrap("head", e);
    }
  }

  async delete(key: string) {
    await rm(this.file(key), { force: true }).catch((e) => wrap("delete", e));
  }

  async ping() {
    await mkdir(this.root, { recursive: true, mode: 0o700 }).catch((e) => wrap("ping", e));
    await access(this.root, constants.W_OK).catch((e) => wrap("ping", e));
  }
}
