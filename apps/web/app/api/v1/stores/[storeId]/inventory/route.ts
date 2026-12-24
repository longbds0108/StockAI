import { paginationSchema } from "@stockai/shared";
import { z } from "zod";
import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { INVENTORY_FILTERS, listInventory } from "@/lib/server/services/inventory";

export const runtime = "nodejs";
type P = { storeId: string };

const listQuery = paginationSchema.extend({
  q: z.string().trim().max(120).optional(),
  filter: z.enum(INVENTORY_FILTERS).default("all"),
  barcode: z.string().trim().min(1).max(64).optional(),
});

export const GET = apiRoute<P>(async ({ actor, params, url }) => {
  const access = await requireStoreAccess(actor, params.storeId, "inventory.read");
  const q = listQuery.parse(Object.fromEntries(url.searchParams));
  const { items, nextCursor } = await listInventory(access, { limit: q.limit, cursor: q.cursor, q: q.q || undefined, filter: q.filter, barcode: q.barcode });
  return { data: items, nextCursor };
});
