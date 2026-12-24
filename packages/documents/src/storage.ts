import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * Private document storage. Keys are `<storeId>/<random uuid>`: no user-controlled path parts,
 * so a key can never escape the root or name another store's folder. Files are never served
 * statically; the app streams them only after a store-scoped permission check.
 * An S3-compatible adapter (spec §2) implements the same interface later.
 */
export interface DocumentStorage {
  readonly driver: string;
  put(key: string, bytes: Uint8Array): Promise<void>;
  get(key: string): Promise<Buffer>;
}

const KEY_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function newObjectKey(storeId: string): string {
  const key = `${storeId.toLowerCase()}/${randomUUID()}`;
  assertKey(key);
  return key;
}

function assertKey(key: string) {
  if (!KEY_RE.test(key)) throw new Error("Invalid storage key");
}

export class LocalFsStorage implements DocumentStorage {
  readonly driver = "local";
  constructor(private readonly root: string) {
    if (!path.isAbsolute(root)) throw new Error("Storage root must be an absolute path");
  }

  private file(key: string) {
    assertKey(key);
    const full = path.resolve(/*turbopackIgnore: true*/ this.root, key);
    if (!full.startsWith(path.resolve(this.root) + path.sep)) throw new Error("Invalid storage key");
    return full;
  }

  async put(key: string, bytes: Uint8Array) {
    const full = this.file(key);
    await mkdir(path.dirname(full), { recursive: true, mode: 0o700 });
    // write-then-rename so a reader never sees a half-written file; never overwrite (keys are random)
    const tmp = `${full}.${randomUUID()}.tmp`;
    await writeFile(tmp, bytes, { mode: 0o600, flag: "wx" });
    await rename(tmp, full);
  }

  async get(key: string) {
    return readFile(this.file(key));
  }
}

/** Default root: `<repo>/.data/documents` (gitignored), or STORAGE_LOCAL_DIR. */
export function createStorage(env: { STORAGE_LOCAL_DIR?: string } = { STORAGE_LOCAL_DIR: process.env.STORAGE_LOCAL_DIR }): DocumentStorage {
  // runtime paths: not traced into the server bundle (documents are data, never deployed code)
  const root = env.STORAGE_LOCAL_DIR || path.resolve(/*turbopackIgnore: true*/ findRepoRoot(), ".data/documents");
  return new LocalFsStorage(path.resolve(/*turbopackIgnore: true*/ root));
}

function findRepoRoot(): string {
  // apps/web, apps/worker and packages/* all sit two levels below the repo root
  const here = process.cwd();
  return /[/\\](apps|packages)[/\\][^/\\]+$/.test(here) ? path.resolve(/*turbopackIgnore: true*/ here, "../..") : here;
}
