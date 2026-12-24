import { dailySalesSchema } from "@stockai/shared";
import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { recordDailySales } from "@/lib/server/services/sales";

export const runtime = "nodejs";
type P = { storeId: string };

export const POST = apiRoute<P>(async ({ actor, params, body, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "inventory.move");
  return { status: 201, data: await recordDailySales(access, dailySalesSchema.parse(body), requestId) };
});
