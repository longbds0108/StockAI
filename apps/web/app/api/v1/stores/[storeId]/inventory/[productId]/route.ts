import { paginationSchema } from "@stockai/shared";
import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { getInventoryItem, listMovements } from "@/lib/server/services/inventory";

export const runtime = "nodejs";
type P = { storeId: string; productId: string };

/** Balance for one product plus its movement history (newest first). */
export const GET = apiRoute<P>(async ({ actor, params, url }) => {
  const access = await requireStoreAccess(actor, params.storeId, "inventory.read");
  const q = paginationSchema.parse(Object.fromEntries(url.searchParams));
  const item = await getInventoryItem(access, params.productId);
  const { items, nextCursor } = await listMovements(access, params.productId, { limit: q.limit, cursor: q.cursor });
  return { data: { item, movements: items }, nextCursor };
});
