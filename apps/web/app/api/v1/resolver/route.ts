import { authorizeLink } from "@/lib/server/http/link-token";
import { publicRoute } from "@/lib/server/http/route";
import { recordDecision, viewCase } from "@/lib/server/services/resolver";

export const runtime = "nodejs";

/** The disputed order, for the independent resolver. The token is the credential, sent in a header. */
export const GET = publicRoute(async ({ req }) => ({ data: await viewCase(await authorizeLink(req)) }));
/** Keeps the reasons and returns their hash, which the resolver then signs on the chain. */
export const POST = publicRoute(async ({ req, body, requestId }) => ({ status: 201, data: await recordDecision(await authorizeLink(req), (body ?? {}) as { supplierAmountMinor?: unknown; reason?: unknown }, requestId) }));
/** Reads the escrow from the chain now, after the resolver's own transaction. */
export const PUT = publicRoute(async ({ req }) => ({ data: await viewCase(await authorizeLink(req), { refresh: true }) }));
