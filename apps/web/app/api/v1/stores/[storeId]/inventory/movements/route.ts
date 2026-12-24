import { recordMovementSchema } from "@stockai/shared";
import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { recordMovement } from "@/lib/server/services/inventory";

export const runtime = "nodejs";
type P = { storeId: string };

export const POST = apiRoute<P>(async ({ actor, params, body, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "inventory.move");
  return { status: 201, data: await recordMovement(access, recordMovementSchema.parse(body), requestId) };
});
