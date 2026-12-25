import path from "node:path";
import { LocalStorageProvider } from "./storage-local";
import { R2StorageProvider } from "./storage-r2";
import { StorageError, type StorageProvider } from "./storage-types";

export * from "./storage-types";
export { LocalStorageProvider } from "./storage-local";
/** kept for existing imports */
export { LocalStorageProvider as LocalFsStorage } from "./storage-local";
export { R2StorageProvider, type R2Config } from "./storage-r2";

export type StorageEnv = {
  STORAGE_DRIVER?: string;
  STORAGE_LOCAL_DIR?: string;
  STORAGE_ENDPOINT?: string;
  STORAGE_BUCKET?: string;
  STORAGE_REGION?: string;
  STORAGE_ACCESS_KEY?: string;
  STORAGE_SECRET_KEY?: string;
};

export const STORAGE_ENV_NAMES = [
  "STORAGE_DRIVER",
  "STORAGE_LOCAL_DIR",
  "STORAGE_ENDPOINT",
  "STORAGE_BUCKET",
  "STORAGE_REGION",
  "STORAGE_ACCESS_KEY",
  "STORAGE_SECRET_KEY",
] as const satisfies readonly (keyof StorageEnv)[];

/** Names of missing settings only; never a value. */
export function storageConfigProblems(env: StorageEnv): string[] {
  const driver = env.STORAGE_DRIVER || "local";
  if (driver === "local") return [];
  if (driver !== "r2") return ["STORAGE_DRIVER must be local or r2"];
  const missing = (["STORAGE_ENDPOINT", "STORAGE_BUCKET", "STORAGE_ACCESS_KEY", "STORAGE_SECRET_KEY"] as const).filter((k) => !env[k]).map((k) => `${k} is required for STORAGE_DRIVER=r2`);
  if (env.STORAGE_ENDPOINT) {
    try {
      const u = new URL(env.STORAGE_ENDPOINT);
      const loopback = u.hostname === "localhost" || u.hostname === "127.0.0.1";
      if (u.protocol !== "https:" && !loopback) missing.push("STORAGE_ENDPOINT must be https");
      if (u.pathname !== "/" || u.search) missing.push("STORAGE_ENDPOINT must not contain a path or the bucket name");
    } catch {
      missing.push("STORAGE_ENDPOINT must be a URL");
    }
  }
  return missing;
}

/** The provider selected by STORAGE_DRIVER: `local` (default, development) or `r2` (staging, production). */
export function createStorage(env: StorageEnv = process.env as StorageEnv): StorageProvider {
  const problems = storageConfigProblems(env);
  if (problems.length > 0) throw new StorageError("CONFIG", `Invalid storage configuration: ${problems.join("; ")}`);
  if (env.STORAGE_DRIVER === "r2") {
    return new R2StorageProvider({
      endpoint: env.STORAGE_ENDPOINT!,
      bucket: env.STORAGE_BUCKET!,
      region: env.STORAGE_REGION || "auto",
      accessKeyId: env.STORAGE_ACCESS_KEY!,
      secretAccessKey: env.STORAGE_SECRET_KEY!,
    });
  }
  // runtime paths: not traced into the server bundle (documents are data, never deployed code)
  const root = env.STORAGE_LOCAL_DIR || path.resolve(/*turbopackIgnore: true*/ findRepoRoot(), ".data/documents");
  return new LocalStorageProvider(path.resolve(/*turbopackIgnore: true*/ root));
}

function findRepoRoot(): string {
  // apps/web, apps/worker and packages/* all sit two levels below the repo root
  const here = process.cwd();
  return /[/\\](apps|packages)[/\\][^/\\]+$/.test(here) ? path.resolve(/*turbopackIgnore: true*/ here, "../..") : here;
}
