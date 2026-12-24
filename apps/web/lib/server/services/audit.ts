import type { Prisma } from "@stockai/db";
import { getDb } from "../db";
import { hashObject } from "../hash";
import type { StoreAccess } from "../permissions/access";

type Tx = Prisma.TransactionClient;

export type AuditInput = {
  storeId: string | null;
  actorId: string | null;
  action: string;
  resource: string;
  resourceId?: string | null;
  before?: unknown;
  after?: unknown;
  requestId?: string | null;
};

/** Appends one audit event inside the caller's transaction. Stores hashes, not payloads. */
export async function recordAudit(tx: Tx, input: AuditInput) {
  await tx.auditEvent.create({
    data: {
      storeId: input.storeId,
      actorType: input.actorId ? "USER" : "SYSTEM",
      actorId: input.actorId,
      action: input.action,
      resource: input.resource,
      resourceId: input.resourceId ?? null,
      beforeHash: input.before === undefined ? null : hashObject(input.before),
      afterHash: input.after === undefined ? null : hashObject(input.after),
      requestId: input.requestId ?? null,
    },
  });
}

export type AuditEventDto = {
  id: string;
  action: string;
  resource: string;
  resourceId: string | null;
  actorType: "USER" | "SYSTEM";
  actor: { id: string; email: string | null; name: string | null } | null;
  beforeHash: string | null;
  afterHash: string | null;
  requestId: string | null;
  at: string;
};

export async function listAudit(
  access: StoreAccess,
  opts: { limit: number; cursor?: string },
): Promise<{ items: AuditEventDto[]; nextCursor: string | null }> {
  const db = getDb();
  const rows = await db.auditEvent.findMany({
    where: { storeId: access.storeId },
    orderBy: [{ at: "desc" }, { id: "desc" }],
    take: opts.limit + 1,
    ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
  });
  const page = rows.slice(0, opts.limit);
  const actorIds = [...new Set(page.map((r) => r.actorId).filter(Boolean) as string[])];
  const users = actorIds.length
    ? await db.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, email: true, name: true } })
    : [];
  const byId = new Map(users.map((u) => [u.id, u]));
  return {
    items: page.map((r) => ({
      id: r.id,
      action: r.action,
      resource: r.resource,
      resourceId: r.resourceId,
      actorType: r.actorType,
      actor: r.actorId ? (byId.get(r.actorId) ?? { id: r.actorId, email: null, name: null }) : null,
      beforeHash: r.beforeHash,
      afterHash: r.afterHash,
      requestId: r.requestId,
      at: r.at.toISOString(),
    })),
    nextCursor: rows.length > opts.limit ? (page[page.length - 1]?.id ?? null) : null,
  };
}
