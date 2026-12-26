import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { objectBody } from "@/lib/server/http/body";
import { walletToken } from "@/lib/server/services/owner-wallet";
import { advanceOperation, checkOperation } from "@/lib/server/services/treasury";

export const runtime = "nodejs";
type P = { storeId: string; operationId: string };

/** The browser reports a step before it takes it: sign, send, refused, cancel or dismiss. */
export const PATCH = apiRoute<P>(async ({ actor, params, body, req, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "treasury.manage");
  return { data: await advanceOperation(access, params.operationId, objectBody(body) as { step: unknown }, { requestId, userToken: walletToken(req) }) };
});

/** Reads the outcome from the chain. */
export const POST = apiRoute<P>(async ({ actor, params, req }) => ({ data: await checkOperation(await requireStoreAccess(actor, params.storeId, "treasury.manage"), params.operationId, walletToken(req)) }), { storeResponse: false });
