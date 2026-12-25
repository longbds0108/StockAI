import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { objectBody } from "@/lib/server/http/body";
import { advanceOperation, checkOperation } from "@/lib/server/services/treasury";

export const runtime = "nodejs";
type P = { storeId: string; operationId: string };

/** The browser reports a step before it takes it: sign, send, cancel or dismiss. */
export const PATCH = apiRoute<P>(async ({ actor, params, body, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "treasury.manage");
  return { data: await advanceOperation(access, params.operationId, objectBody(body) as { step: unknown }, requestId) };
});

/** Reads the outcome from the chain. */
export const POST = apiRoute<P>(async ({ actor, params }) => ({ data: await checkOperation(await requireStoreAccess(actor, params.storeId, "treasury.manage"), params.operationId) }), { storeResponse: false });
