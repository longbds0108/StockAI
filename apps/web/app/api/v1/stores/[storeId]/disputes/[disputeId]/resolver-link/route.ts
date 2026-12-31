import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { createResolverLink, revokeResolverLink } from "@/lib/server/services/resolver";

export const runtime = "nodejs";
type P = { storeId: string; disputeId: string };

/**
 * The one live link to the case for the independent resolver. The URL (token) is returned once and only its hash is
 * stored, so the response is not kept for idempotent replay. Repeating the request is safe: it replaces the link.
 */
export const POST = apiRoute<P>(async ({ actor, params, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "treasury.manage");
  return { status: 201, data: await createResolverLink(access, params.disputeId, requestId) };
}, { storeResponse: false });

export const DELETE = apiRoute<P>(async ({ actor, params, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "treasury.manage");
  return { data: await revokeResolverLink(access, params.disputeId, requestId) };
});
