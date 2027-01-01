import { readFileSync } from "node:fs";
import path from "node:path";
import { createPrismaClient, type Db } from "@stockai/db";
import { getDb } from "@/lib/server/db";

const FILES = { stockai_web: "roles.sql", stockai_payments: "roles-payments.sql" } as const;

/** A connection with exactly the rights this role has in production, read from the file that gives them. */
export async function roleDb(role: keyof typeof FILES): Promise<Db> {
  const sql = readFileSync(path.resolve(import.meta.dirname, "../../../packages/db/prisma", FILES[role]), "utf8").replace(/^(--|\\).*$/gm, "");
  const grants = sql.split(";").map((s) => s.trim()).filter((s) => /^(GRANT|REVOKE)\s/.test(s));
  for (const r of ["stockai_web", "stockai_worker", "stockai_payments"]) {
    await getDb().$executeRawUnsafe(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${r}') THEN CREATE ROLE ${r} LOGIN NOINHERIT; END IF; END $$`);
  }
  for (const g of grants) await getDb().$executeRawUnsafe(g);
  const url = new URL(process.env.TEST_DATABASE_URL!);
  url.searchParams.set("options", `-c role=${role}`);
  return createPrismaClient(url.href, { applicationName: `${role}-test`, poolMax: 2 });
}
