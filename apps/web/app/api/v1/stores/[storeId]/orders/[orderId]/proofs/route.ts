import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { objectBody } from "@/lib/server/http/body";
import { addDeliveryProof } from "@/lib/server/services/disputes";

export const runtime = "nodejs";
type P = { storeId: string; orderId: string };

export const POST = apiRoute<P>(async ({ actor, params, body, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "order.receive");
  return { status: 201, data: await addDeliveryProof(access, params.orderId, objectBody(body) as never, requestId) };
});
