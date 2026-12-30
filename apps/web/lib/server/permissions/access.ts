import { cache } from "react";
import { can, type Permission, type Role } from "@stockai/domain";
import { AppError, forbidden } from "@stockai/shared";
import type { Actor } from "../auth/actor";
import { getDb } from "../db";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: string) => UUID_RE.test(v);

/** Read once while a page is made: its frame, its title and its content all ask. */
const membershipOf = cache((storeId: string, userId: string) =>
  getDb().membership.findUnique({ where: { storeId_userId: { storeId, userId } }, select: { role: true, active: true } }),
);

declare const accessBrand: unique symbol;
/**
 * Proof that the actor holds an active membership in `storeId` with the needed permission.
 * Services take this instead of a raw storeId so a tenant check cannot be skipped.
 */
export type StoreAccess = {
  readonly storeId: string;
  readonly userId: string;
  readonly role: Role;
  readonly [accessBrand]: true;
};

/**
 * Reads the membership from the database (never from the request body).
 * Non-members get 404 so store ids are not confirmable; members without the
 * permission get 403.
 */
export async function requireStoreAccess(
  actor: Actor,
  storeId: string,
  permission: Permission,
): Promise<StoreAccess> {
  if (!isUuid(storeId)) throw new AppError("NOT_FOUND", "Store not found");
  const membership = await membershipOf(storeId, actor.userId);
  if (!membership || !membership.active) throw new AppError("NOT_FOUND", "Store not found");
  if (!can(membership.role, permission)) throw forbidden();
  return { storeId, userId: actor.userId, role: membership.role } as StoreAccess;
}

export function hasPermission(access: StoreAccess, permission: Permission): boolean {
  return can(access.role, permission);
}
