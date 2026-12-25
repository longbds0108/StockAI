import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { requireRecentSignIn } from "@/lib/server/auth/actor";
import { prepareOperation, type PrepareInput } from "@/lib/server/services/treasury";

export const runtime = "nodejs";

/** Builds one operation of a fixed list for the owner's passkey to sign. Nothing is sent from here. */
export const POST = apiRoute<{ storeId: string }>(async ({ actor, params, body, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "treasury.manage");
  requireRecentSignIn(actor);
  return { status: 201, data: await prepareOperation(access, body as PrepareInput, requestId) };
});
