import { AppError, type addMemberSchema, type updateMemberSchema } from "@stockai/shared";
import type { z } from "zod";
import { getDb } from "../db";
import { isUuid, type StoreAccess } from "../permissions/access";
import { recordAudit } from "./audit";

export type MemberDto = {
  id: string;
  userId: string;
  email: string | null;
  name: string | null;
  role: "OWNER" | "MANAGER" | "STAFF" | "VIEWER";
  active: boolean;
  createdAt: string;
};

type Row = {
  id: string;
  userId: string;
  role: MemberDto["role"];
  active: boolean;
  createdAt: Date;
  user: { email: string | null; name: string | null };
};

const toDto = (m: Row): MemberDto => ({
  id: m.id,
  userId: m.userId,
  email: m.user.email,
  name: m.user.name,
  role: m.role,
  active: m.active,
  createdAt: m.createdAt.toISOString(),
});

const include = { user: { select: { email: true, name: true } } } as const;

export async function listMembers(access: StoreAccess): Promise<MemberDto[]> {
  const rows = await getDb().membership.findMany({
    where: { storeId: access.storeId },
    include,
    orderBy: [{ role: "asc" }, { createdAt: "asc" }],
  });
  return rows.map(toDto);
}

/**
 * Owner adds a person by email. If they never signed in, a user row is created and
 * linked when they first sign in with that email. OWNER cannot be assigned (P0: one owner).
 */
export async function addMember(
  access: StoreAccess,
  input: z.infer<typeof addMemberSchema>,
  requestId?: string,
): Promise<MemberDto> {
  return getDb().$transaction(async (tx) => {
    const user = await tx.user.upsert({
      where: { email: input.email },
      update: {},
      create: { email: input.email },
    });
    const existing = await tx.membership.findUnique({
      where: { storeId_userId: { storeId: access.storeId, userId: user.id } },
      include,
    });
    if (existing?.active) throw new AppError("ALREADY_MEMBER", "This person is already a member of the store");
    if (existing?.role === "OWNER") throw new AppError("CONFLICT", "The owner membership cannot be changed here");

    const membership = existing
      ? await tx.membership.update({ where: { id: existing.id }, data: { active: true, role: input.role }, include })
      : await tx.membership.create({ data: { storeId: access.storeId, userId: user.id, role: input.role }, include });

    await recordAudit(tx, {
      storeId: access.storeId,
      actorId: access.userId,
      action: existing ? "member.reactivate" : "member.add",
      resource: "membership",
      resourceId: membership.id,
      before: existing ? toDto(existing) : undefined,
      after: toDto(membership),
      requestId,
    });
    return toDto(membership);
  });
}

export async function updateMember(
  access: StoreAccess,
  memberId: string,
  input: z.infer<typeof updateMemberSchema>,
  requestId?: string,
): Promise<MemberDto> {
  if (!isUuid(memberId)) throw new AppError("NOT_FOUND", "Member not found");
  return getDb().$transaction(async (tx) => {
    // storeId in the filter keeps this tenant-scoped even with a guessed member id.
    const before = await tx.membership.findFirst({ where: { id: memberId, storeId: access.storeId }, include });
    if (!before) throw new AppError("NOT_FOUND", "Member not found");
    if (before.role === "OWNER") throw new AppError("FORBIDDEN", "The owner membership cannot be changed");
    const after = await tx.membership.update({ where: { id: before.id }, data: input, include });
    await recordAudit(tx, {
      storeId: access.storeId,
      actorId: access.userId,
      action: "member.update",
      resource: "membership",
      resourceId: after.id,
      before: toDto(before),
      after: toDto(after),
      requestId,
    });
    return toDto(after);
  });
}
