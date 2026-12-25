import { createPrismaClient, type Db } from "@stockai/db";
import { getEnv } from "./env";

const g = globalThis as unknown as { __stockaiDb?: Db };

/** One Prisma client per process (survives dev hot reload). */
export function getDb(): Db {
  if (!g.__stockaiDb) g.__stockaiDb = createPrismaClient(getEnv().DATABASE_URL, { applicationName: "stockai-web" });
  return g.__stockaiDb;
}
