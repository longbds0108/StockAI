import { apiRoute, requireIfMatchVersion } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { objectBody } from "@/lib/server/http/body";
import { recordPayment } from "@/lib/server/services/payments";

export const runtime = "nodejs";
type P = { storeId: string; orderId: string };

/** A payment made outside StockAI, recorded by hand (spec §7). Moves no money. */
export const POST = apiRoute<P>(async ({ actor, params, body, req, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "payment.record");
  return { status: 201, data: await recordPayment(access, params.orderId, requireIfMatchVersion(req), objectBody(body), requestId) };
});
