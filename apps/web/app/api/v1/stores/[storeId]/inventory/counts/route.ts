import { recordCountSchema } from "@stockai/shared";
import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { recordCount } from "@/lib/server/services/inventory";

export const runtime = "nodejs";
type P = { storeId: string };

export const POST = apiRoute<P>(async ({ actor, params, body, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "inventory.count");
  return { status: 201, data: await recordCount(access, recordCountSchema.parse(body), requestId) };
});
