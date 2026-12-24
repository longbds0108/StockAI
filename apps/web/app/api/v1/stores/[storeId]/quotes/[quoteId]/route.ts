import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { getQuote } from "@/lib/server/services/quotes";

export const runtime = "nodejs";
type P = { storeId: string; quoteId: string };

export const GET = apiRoute<P>(async ({ actor, params }) => {
  const access = await requireStoreAccess(actor, params.storeId, "supplier.read");
  return { data: await getQuote(access, params.quoteId) };
});
