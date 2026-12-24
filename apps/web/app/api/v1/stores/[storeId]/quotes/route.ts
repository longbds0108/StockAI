import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { objectBody } from "@/lib/server/http/body";
import { createQuote, listQuotes } from "@/lib/server/services/quotes";

export const runtime = "nodejs";
type P = { storeId: string };

export const GET = apiRoute<P>(async ({ actor, params, url }) => {
  const access = await requireStoreAccess(actor, params.storeId, "supplier.read");
  return { data: await listQuotes(access, { supplierId: url.searchParams.get("supplierId") ?? undefined, status: url.searchParams.get("status") ?? undefined }) };
});

export const POST = apiRoute<P>(async ({ actor, params, body, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "quote.create");
  return { status: 201, data: await createQuote(access, objectBody(body) as never, requestId) };
});
