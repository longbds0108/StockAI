import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getActor, type Actor } from "./auth/actor";
import { listMyStores, type StoreDto } from "./services/stores";

export const ACTIVE_STORE_COOKIE = "stockai_store";

/** Signed-in actor, their stores and the active one (from a cookie, re-validated). Null when signed out. Read once per request. */
export const findAppContext = cache(async (): Promise<{ actor: Actor; stores: StoreDto[]; store: StoreDto | null } | null> => {
  const actor = await getActor();
  if (!actor) return null;
  const stores = await listMyStores(actor);
  const wanted = (await cookies()).get(ACTIVE_STORE_COOKIE)?.value;
  return { actor, stores, store: stores.find((s) => s.id === wanted) ?? stores[0] ?? null };
});

/** For /app pages. */
export async function getAppContext(): Promise<{ actor: Actor; stores: StoreDto[]; store: StoreDto }> {
  const ctx = await findAppContext();
  if (!ctx) redirect("/login");
  if (!ctx.store) redirect("/onboarding");
  return { actor: ctx.actor, stores: ctx.stores, store: ctx.store };
}
