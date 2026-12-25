import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { inventoryValuation } from "@/lib/server/services/finance";

export const runtime = "nodejs";
type P = { storeId: string };

export const GET = apiRoute<P>(async ({ actor, params }) => {
  const access = await requireStoreAccess(actor, params.storeId, "finance.read");
  return { data: await inventoryValuation(access) };
});
