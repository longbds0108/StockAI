import { correctMovementSchema } from "@stockai/shared";
import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { correctMovement } from "@/lib/server/services/inventory";

export const runtime = "nodejs";
type P = { storeId: string; movementId: string };

export const POST = apiRoute<P>(async ({ actor, params, body, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "inventory.correct");
  const { reason } = correctMovementSchema.parse(body);
  return { status: 201, data: await correctMovement(access, params.movementId, reason, requestId) };
});
