import { getDb } from "../db";
import type { StoreAccess } from "../permissions/access";
import { resolvePeriod, type Period } from "./finance";

/** ?period=today|7d|30d|month, or ?from=YYYY-MM-DD&to=YYYY-MM-DD, in the store's calendar. */
export async function periodOf(access: StoreAccess, q: URLSearchParams): Promise<Period> {
  const store = await getDb().store.findUniqueOrThrow({ where: { id: access.storeId }, select: { timezone: true } });
  return resolvePeriod({ period: q.get("period") ?? undefined, from: q.get("from") ?? undefined, to: q.get("to") ?? undefined }, store.timezone);
}
