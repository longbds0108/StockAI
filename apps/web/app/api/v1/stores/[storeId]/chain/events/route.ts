import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { listChainEvents } from "@/lib/server/services/treasury";

export const runtime = "nodejs";

export const GET = apiRoute<{ storeId: string }>(async ({ actor, params, url }) => {
  const { items, nextCursor } = await listChainEvents(await requireStoreAccess(actor, params.storeId, "store.read"), { before: url.searchParams.get("cursor") ?? undefined });
  return { data: items, nextCursor };
});
