import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { objectBody } from "@/lib/server/http/body";
import { recordOwnerAnswer } from "@/lib/server/services/supplier-links";

export const runtime = "nodejs";
type P = { storeId: string; orderId: string };

/** Owner records the supplier's answer received by phone or Zalo. Stored as OWNER_PHONE, never as a direct supplier answer. */
export const POST = apiRoute<P>(async ({ actor, params, body, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "order.supplierConfirm");
  const b = objectBody(body);
  return { status: 201, data: await recordOwnerAnswer(access, params.orderId, { decision: b.decision, note: b.note, reference: b.reference }, requestId) };
});
