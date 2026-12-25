import { authorizeLink } from "@/lib/server/http/link-token";
import { publicRoute } from "@/lib/server/http/route";
import { respondSupplierLink, viewSupplierLink } from "@/lib/server/services/supplier-links";

export const runtime = "nodejs";

export const GET = publicRoute(async ({ req }) => ({ data: await viewSupplierLink(await authorizeLink(req)) }));

export const POST = publicRoute(async ({ req, body, requestId }) => ({
  data: await respondSupplierLink(await authorizeLink(req), (body ?? {}) as { decision: unknown; note?: unknown; proposal?: unknown }, requestId),
}));
