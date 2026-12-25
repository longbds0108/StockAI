/**
 * Local documents → R2. Dry run by default; `--apply` copies. Never deletes the local files.
 *   DATABASE_URL=… STORAGE_ENDPOINT=… STORAGE_BUCKET=… STORAGE_ACCESS_KEY=… STORAGE_SECRET_KEY=… \
 *     pnpm --filter @stockai/worker storage:migrate -- --from /path/to/.data/documents [--apply]
 * Settings come from the environment only (not from .env), so the database and bucket are always chosen on purpose.
 */
import path from "node:path";
import { existsSync } from "node:fs";
import { createPrismaClient, describeUrl } from "@stockai/db";
import { createStorage, LocalStorageProvider, migrateStorage } from "@stockai/documents";
import { safeErrorMessage } from "@stockai/shared";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const from = args[args.indexOf("--from") + 1];
try {
  if (!args.includes("--from") || !from || !existsSync(from)) throw new Error("--from must name the existing local documents folder");
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
  const target = createStorage({ ...process.env, STORAGE_DRIVER: "r2" });
  await target.ping();
  console.log(`${apply ? "APPLY" : "DRY RUN"}: database ${describeUrl(process.env.DATABASE_URL)}, bucket ${process.env.STORAGE_BUCKET}`);
  const db = createPrismaClient(process.env.DATABASE_URL, { poolMax: 2, applicationName: "stockai-storage-migrate" });
  const report = await migrateStorage(db, new LocalStorageProvider(path.resolve(from)), target, { apply, onProgress: (r) => console.log(`… ${r.documents} documents checked`) });
  await db.$disconnect();
  console.log(JSON.stringify(report, null, 2));
  // any document that is not safely in the target keeps the exit code at 1: do not switch STORAGE_DRIVER yet
  process.exitCode = report.problems.length > 0 ? 1 : 0;
} catch (e) {
  console.error(safeErrorMessage(e, 1000));
  process.exitCode = 1;
}
