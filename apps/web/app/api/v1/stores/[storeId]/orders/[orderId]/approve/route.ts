import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { requireRecentSignIn } from "@/lib/server/auth/actor";
import { objectBody } from "@/lib/server/http/body";
import { approveOrder } from "@/lib/server/services/orders";

export const runtime = "nodejs";
type P = { storeId: string; orderId: string };

export const POST = apiRoute<P>(async ({ actor, params, body, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "order.approve");
  requireRecentSignIn(actor);
  const b = objectBody(body);
  return { data: await approveOrder(access, params.orderId, { revision: Number(b.revision), approvedHash: String(b.approvedHash ?? "") }, { requestId }) };
});
