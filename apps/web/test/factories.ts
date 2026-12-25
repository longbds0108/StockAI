import { randomUUID } from "node:crypto";
import type { Role } from "@stockai/domain";
import type { CreateProductInput } from "@stockai/shared";
import type { Actor } from "@/lib/server/auth/actor";
import { getDb } from "@/lib/server/db";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { createProduct } from "@/lib/server/services/products";
import { createStore } from "@/lib/server/services/stores";

export async function makeUser(label = "user"): Promise<Actor> {
  const email = `${label}-${randomUUID()}@test.local`;
  const u = await getDb().user.create({ data: { email } });
  return { userId: u.id, email };
}

/** A store with an owner plus optional members, each with their own actor. */
export async function makeStore(name = "Test store", over: { locale?: string; country?: string } = {}) {
  const owner = await makeUser("owner");
  const store = await createStore(owner, { name, category: "GROCERY", mode: "WEB2_VND", timezone: "Asia/Ho_Chi_Minh", ...over });
  return { store, owner };
}

export async function addMemberDirect(storeId: string, role: Role, active = true): Promise<Actor> {
  const actor = await makeUser(role.toLowerCase());
  await getDb().membership.create({ data: { storeId, userId: actor.userId, role, active } });
  return actor;
}

export const productInput = (over: Partial<CreateProductInput> = {}): CreateProductInput => ({
  sku: `SKU-${randomUUID().slice(0, 8)}`,
  name: "Coca-Cola 330ml",
  baseUnit: "lon",
  reviewDays: 7,
  packSize: 24,
  safetyStock: 20,
  leadDays: 2,
  ...over,
});

export async function makeProduct(owner: Actor, storeId: string, over: Partial<CreateProductInput> = {}) {
  const access = await requireStoreAccess(owner, storeId, "product.create");
  return createProduct(access, productInput(over));
}

/** Expects a promise to reject with an AppError of the given code. */
export async function expectCode(p: Promise<unknown>, code: string) {
  await p.then(
    () => {
      throw new Error(`Expected ${code}, but the call succeeded`);
    },
    (err: { code?: string }) => {
      if (err?.code !== code) throw new Error(`Expected ${code}, got ${err?.code ?? String(err)}`);
    },
  );
}
