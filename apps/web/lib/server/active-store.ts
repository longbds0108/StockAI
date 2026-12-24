import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getActor, type Actor } from "./auth/actor";
import { listMyStores, type StoreDto } from "./services/stores";

export const ACTIVE_STORE_COOKIE = "stockai_store";

/** For /app pages: signed-in actor, their stores and the active one (from a cookie, re-validated). */
export async function getAppContext(): Promise<{ actor: Actor; stores: StoreDto[]; store: StoreDto }> {
  const actor = await getActor();
  if (!actor) redirect("/login");
  const stores = await listMyStores(actor);
  if (stores.length === 0) redirect("/onboarding");
  const wanted = (await cookies()).get(ACTIVE_STORE_COOKIE)?.value;
  const store = stores.find((s) => s.id === wanted) ?? stores[0]!;
  return { actor, stores, store };
}
