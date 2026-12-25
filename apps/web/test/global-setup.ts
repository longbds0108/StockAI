import { execFileSync } from "node:child_process";
import path from "node:path";
import { createPrismaClient } from "@stockai/db";
import { loadTestEnv } from "./env";

/** Fresh schema for every run: drop, then apply the real migrations. */
export default async function setup() {
  const url = loadTestEnv();
  const db = createPrismaClient(url);
  await db.$executeRawUnsafe("DROP SCHEMA IF EXISTS public CASCADE");
  await db.$executeRawUnsafe("CREATE SCHEMA public");
  await db.$disconnect();
  execFileSync("pnpm", ["exec", "prisma", "migrate", "deploy"], {
    cwd: path.resolve(import.meta.dirname, "../../../packages/db"),
    env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url },
    stdio: "pipe",
  });
}
