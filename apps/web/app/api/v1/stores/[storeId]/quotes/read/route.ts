import { apiRoute } from "@/lib/server/http/route";
import { objectBody } from "@/lib/server/http/body";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { readQuoteDraft } from "@/lib/server/services/quotes";

export const runtime = "nodejs";
type P = { storeId: string };

/** Reads a message or a recognized photo into suggestions for the quote form. Saves nothing, so nothing is replayed either. */
export const POST = apiRoute<P>(
  async ({ actor, params, body }) => {
    const access = await requireStoreAccess(actor, params.storeId, "quote.create");
    return { data: await readQuoteDraft(access, objectBody(body)) };
  },
  { storeResponse: false },
);
