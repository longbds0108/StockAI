import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { resolverLink } from "@/lib/server/services/resolver";

export const runtime = "nodejs";

/** A link to the case for the independent resolver. Never stored: it holds a secret. */
export const POST = apiRoute<{ storeId: string; disputeId: string }>(async ({ actor, params }) => ({ data: await resolverLink(await requireStoreAccess(actor, params.storeId, "treasury.manage"), params.disputeId) }), { storeResponse: false });
