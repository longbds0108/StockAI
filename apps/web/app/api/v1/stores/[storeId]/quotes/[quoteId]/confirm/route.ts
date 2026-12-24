import { apiRoute, requireIfMatchVersion } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { confirmQuote } from "@/lib/server/services/quotes";

export const runtime = "nodejs";
type P = { storeId: string; quoteId: string };

export const POST = apiRoute<P>(async ({ actor, params, req, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "quote.confirm");
  const version = requireIfMatchVersion(req);
  return { data: await confirmQuote(access, params.quoteId, version, requestId) };
});
