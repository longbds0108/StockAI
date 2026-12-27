import type { Role } from "@stockai/domain";
import { AppError, createStoreSchema } from "@stockai/shared";
import type { z } from "zod";
import type { updateStoreSchema } from "@stockai/shared";
import type { Actor } from "../auth/actor";
import { getDb } from "../db";
import { getEnv } from "../env";
import type { StoreAccess } from "../permissions/access";
import { recordAudit } from "./audit";

export type StoreDto = {
  id: string;
  name: string;
  category: string;
  country: string | null;
  locale: string;
  timezone: string;
  currency: string;
  unitSystem: string;
  staleCountHours: number;
  mode: "WEB2_VND" | "ARC_TESTNET";
  isSynthetic: boolean;
  role: Role;
  createdAt: string;
};

type StoreRow = {
  id: string;
  name: string;
  category: string;
  country: string | null;
  locale: string;
  timezone: string;
  currency: string;
  unitSystem: string;
  staleCountHours: number;
  mode: "WEB2_VND" | "ARC_TESTNET";
  isSynthetic: boolean;
  createdAt: Date;
};

const toDto = (s: StoreRow, role: Role): StoreDto => ({
  id: s.id,
  name: s.name,
  category: s.category,
  country: s.country,
  locale: s.locale,
  timezone: s.timezone,
  currency: s.currency,
  unitSystem: s.unitSystem,
  staleCountHours: s.staleCountHours,
  mode: s.mode,
  isSynthetic: s.isSynthetic,
  role,
  createdAt: s.createdAt.toISOString(),
});

/** Any signed-in user can create a store and becomes its only OWNER. */
export async function createStore(actor: Actor, request: z.input<typeof createStoreSchema>, requestId?: string): Promise<StoreDto> {
  const parsed = createStoreSchema.parse(request);
  const input = { ...parsed, mode: parsed.mode ?? (getEnv().ENABLE_ARC_TESTNET ? ("ARC_TESTNET" as const) : ("WEB2_VND" as const)) };
  if (input.mode === "ARC_TESTNET" && !getEnv().ENABLE_ARC_TESTNET) {
    throw new AppError("FEATURE_DISABLED", "Arc Testnet demo stores are not enabled on this server");
  }
  return getDb().$transaction(async (tx) => {
    const store = await tx.store.create({
      data: {
        ownerUserId: actor.userId,
        name: input.name,
        category: input.category,
        mode: input.mode,
        country: input.country,
        locale: input.locale,
        timezone: input.timezone,
        currency: input.currency,
        unitSystem: input.unitSystem,
        memberships: { create: { userId: actor.userId, role: "OWNER" } },
      },
    });
    const dto = toDto(store, "OWNER");
    await recordAudit(tx, {
      storeId: store.id,
      actorId: actor.userId,
      action: "store.create",
      resource: "store",
      resourceId: store.id,
      after: dto,
      requestId,
    });
    return dto;
  });
}

/** Only stores where the actor has an active membership. */
export async function listMyStores(actor: Actor): Promise<StoreDto[]> {
  const rows = await getDb().membership.findMany({
    where: { userId: actor.userId, active: true },
    include: { store: true },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((m) => toDto(m.store, m.role));
}

export async function getStore(access: StoreAccess): Promise<StoreDto> {
  const store = await getDb().store.findUniqueOrThrow({ where: { id: access.storeId } });
  return toDto(store, access.role);
}

export async function updateStore(
  access: StoreAccess,
  input: z.infer<typeof updateStoreSchema>,
  requestId?: string,
): Promise<StoreDto> {
  return getDb().$transaction(async (tx) => {
    const before = await tx.store.findUniqueOrThrow({ where: { id: access.storeId } });
    const after = await tx.store.update({ where: { id: access.storeId }, data: input });
    await recordAudit(tx, {
      storeId: access.storeId,
      actorId: access.userId,
      action: "store.update",
      resource: "store",
      resourceId: access.storeId,
      before: toDto(before, access.role),
      after: toDto(after, access.role),
      requestId,
    });
    return toDto(after, access.role);
  });
}
