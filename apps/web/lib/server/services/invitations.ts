import { AppError, type addMemberSchema } from "@stockai/shared";
import type { z } from "zod";
import { getDb } from "../db";
import type { Actor } from "../auth/actor";
import { isUuid, type StoreAccess } from "../permissions/access";
import { recordAudit } from "./audit";
import type { MemberDto } from "./members";

/**
 * A person is asked before they belong to a store. Whoever types an email address learns nothing about it, and the person
 * sees the invitation after signing in with exactly that address. StockAI sends no message: the owner tells them.
 */
const LIFE_MS = 14 * 86_400_000;
const open = () => ({ acceptedAt: null, declinedAt: null, revokedAt: null, expiresAt: { gt: new Date() } });

export type InvitationDto = { id: string; email: string; role: MemberDto["role"]; createdAt: string; expiresAt: string };
export type MyInvitationDto = { id: string; storeName: string; role: MemberDto["role"]; invitedBy: string | null; expiresAt: string };

const toDto = (i: { id: string; email: string; role: MemberDto["role"]; createdAt: Date; expiresAt: Date }): InvitationDto => ({
  id: i.id, email: i.email, role: i.role, createdAt: i.createdAt.toISOString(), expiresAt: i.expiresAt.toISOString(),
});
type Tx = Parameters<Parameters<ReturnType<typeof getDb>["$transaction"]>[0]>[0];

/** Inviting the same address again changes the open invitation: its role, and its end starts anew. */
export async function inviteIn(tx: Tx, access: StoreAccess, input: z.infer<typeof addMemberSchema>, requestId?: string): Promise<InvitationDto> {
  const where = { storeId: access.storeId, email: input.email, acceptedAt: null, declinedAt: null, revokedAt: null };
  const data = { role: input.role, invitedBy: access.userId, expiresAt: new Date(Date.now() + LIFE_MS) };
  const before = await tx.storeInvitation.findFirst({ where });
  const after = before
    ? await tx.storeInvitation.update({ where: { id: before.id }, data })
    : await tx.storeInvitation.create({ data: { storeId: access.storeId, email: input.email, ...data } });
  await recordAudit(tx, {
    storeId: access.storeId, actorId: access.userId, action: "member.invite", resource: "store_invitation", resourceId: after.id,
    before: before ? toDto(before) : undefined, after: toDto(after), requestId,
  });
  return toDto(after);
}

/** For the store: who was asked and has not answered. */
export async function listInvitations(access: StoreAccess): Promise<InvitationDto[]> {
  return (await getDb().storeInvitation.findMany({ where: { storeId: access.storeId, ...open() }, orderBy: { createdAt: "asc" }, take: 100 })).map(toDto);
}

export async function cancelInvitation(access: StoreAccess, invitationId: string, requestId?: string) {
  if (!isUuid(invitationId)) throw new AppError("NOT_FOUND", "Invitation not found");
  return getDb().$transaction(async (tx) => {
    const { count } = await tx.storeInvitation.updateMany({ where: { id: invitationId, storeId: access.storeId, ...open() }, data: { revokedAt: new Date() } });
    if (count !== 1) throw new AppError("NOT_FOUND", "Invitation not found");
    await recordAudit(tx, { storeId: access.storeId, actorId: access.userId, action: "member.invite_cancel", resource: "store_invitation", resourceId: invitationId, requestId });
    return { canceled: true };
  });
}

/** An address proves who is asked only because both ways to sign in prove it first (ADR-009). */
const addressOf = (actor: Actor) => actor.email?.trim().toLowerCase() || null;

/** For the person: the stores that asked them. */
export async function listMyInvitations(actor: Actor): Promise<MyInvitationDto[]> {
  const email = addressOf(actor);
  if (!email) return [];
  const db = getDb();
  const rows = await db.storeInvitation.findMany({ where: { email, ...open() }, include: { store: { select: { name: true } } }, orderBy: { createdAt: "desc" }, take: 20 });
  if (rows.length === 0) return [];
  const by = new Map((await db.user.findMany({ where: { id: { in: rows.map((r) => r.invitedBy) } }, select: { id: true, email: true } })).map((u) => [u.id, u.email]));
  return rows.map((r) => ({ id: r.id, storeName: r.store.name, role: r.role, invitedBy: by.get(r.invitedBy) ?? null, expiresAt: r.expiresAt.toISOString() }));
}

export async function answerInvitation(actor: Actor, invitationId: string, answer: "ACCEPT" | "DECLINE", requestId?: string) {
  const email = addressOf(actor);
  if (!email || !isUuid(invitationId)) throw new AppError("NOT_FOUND", "Invitation not found");
  return getDb().$transaction(async (tx) => {
    // the claim and the address are one condition: nobody else can answer, and nobody can answer twice
    const { count } = await tx.storeInvitation.updateMany({ where: { id: invitationId, email, ...open() }, data: answer === "ACCEPT" ? { acceptedAt: new Date() } : { declinedAt: new Date() } });
    if (count !== 1) throw new AppError("NOT_FOUND", "Invitation not found");
    const i = await tx.storeInvitation.findUniqueOrThrow({ where: { id: invitationId }, include: { store: { select: { name: true } } } });
    if (answer === "ACCEPT") {
      const key = { storeId_userId: { storeId: i.storeId, userId: actor.userId } };
      const member = await tx.membership.findUnique({ where: key });
      // somebody who is in the store already keeps the role they have
      if (!member?.active) await tx.membership.upsert({ where: key, create: { storeId: i.storeId, userId: actor.userId, role: i.role }, update: { active: true, role: i.role } });
    }
    await recordAudit(tx, {
      storeId: i.storeId, actorId: actor.userId, action: answer === "ACCEPT" ? "member.join" : "member.decline",
      resource: "store_invitation", resourceId: i.id, after: toDto(i), requestId,
    });
    return { storeId: i.storeId, storeName: i.store.name, joined: answer === "ACCEPT" };
  });
}
