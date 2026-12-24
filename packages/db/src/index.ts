import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client";

export { Prisma, PrismaClient } from "./generated/prisma/client";
export type * from "./generated/prisma/client";
export { ActorType, IdempotencyStatus, Role, StoreCategory, StoreMode } from "./generated/prisma/enums";

export type Db = PrismaClient;

export function createPrismaClient(connectionString: string): PrismaClient {
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}

/**
 * Postgres unique-violation helper (Prisma P2002). With the pg driver adapter the
 * violated constraint arrives as meta.driverAdapterError.cause.constraint.index
 * (e.g. "products_store_id_sku_key"); older engines used meta.target.
 */
export function isUniqueViolation(err: unknown, field?: string): boolean {
  if (typeof err !== "object" || err === null) return false;
  const e = err as {
    code?: string;
    meta?: { target?: unknown; driverAdapterError?: { cause?: { constraint?: { index?: string; fields?: string[] } } } };
  };
  if (e.code !== "P2002") return false;
  if (!field) return true;
  const c = e.meta?.driverAdapterError?.cause?.constraint;
  const names = [c?.index, ...(c?.fields ?? []), ...(Array.isArray(e.meta?.target) ? e.meta.target : [e.meta?.target])]
    .filter((v): v is string => typeof v === "string");
  return names.some((n) => n === field || n.split("_").includes(field));
}
