import { apiRoute, requireIfMatchVersion } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { objectBody } from "@/lib/server/http/body";
import { recordCreditTerms } from "@/lib/server/services/payments";

export const runtime = "nodejs";
type P = { storeId: string; orderId: string };

/** The supplier agreed to be paid later, by a given day. */
export const POST = apiRoute<P>(async ({ actor, params, body, req, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "payment.record");
  return { status: 201, data: await recordCreditTerms(access, params.orderId, requireIfMatchVersion(req), objectBody(body), requestId) };
});
