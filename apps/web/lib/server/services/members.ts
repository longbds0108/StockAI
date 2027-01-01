import { isUniqueViolation } from "@stockai/db";
import { AppError, type addMemberSchema, type updateMemberSchema } from "@stockai/shared";
import type { z } from "zod";
import { getDb } from "../db";
import { isUuid, type StoreAccess } from "../permissions/access";
import { hitRateLimit } from "../rate-limit";
import { recordAudit } from "./audit";
import { inviteIn, type InvitationDto } from "./invitations";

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

/** one person, in a day: enough for a shop, and no way to fill other people's screens */
const INVITES_PER_DAY = 20;

/**
 * Owner asks a person by email to join. They belong to the store once they accept (invitations.ts). Somebody who was a
 * member before and was turned off is turned on again. OWNER cannot be assigned (P0: one owner).
 */
export async function addMember(
  access: StoreAccess,
  input: z.infer<typeof addMemberSchema>,
  requestId?: string,
): Promise<{ invitation: InvitationDto } | { member: MemberDto }> {
  if (await hitRateLimit(`invite:${access.userId}`, INVITES_PER_DAY, 24 * 60 * 60 * 1000)) throw new AppError("RATE_LIMITED", "Too many invitations");
  return getDb().$transaction(async (tx) => {
    // only people of this store are looked up: whether the address has an account is not told
    const existing = await tx.membership.findFirst({ where: { storeId: access.storeId, user: { email: input.email } }, include });
    if (existing?.active) throw new AppError("ALREADY_MEMBER", "This person is already a member of the store");
    if (existing?.role === "OWNER") throw new AppError("CONFLICT", "The owner membership cannot be changed here");
    if (!existing) return { invitation: await inviteIn(tx, access, input, requestId) };

    const membership = await tx.membership.update({ where: { id: existing.id }, data: { active: true, role: input.role }, include });
    await recordAudit(tx, {
      storeId: access.storeId,
      actorId: access.userId,
      action: "member.reactivate",
      resource: "membership",
      resourceId: membership.id,
      before: toDto(existing),
      after: toDto(membership),
      requestId,
    });
    return { member: toDto(membership) };
  }).catch((err) => {
    // two invitations of the same address at the same moment
    if (isUniqueViolation(err)) throw new AppError("CONFLICT", "This person was invited a moment ago");
    throw err;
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
