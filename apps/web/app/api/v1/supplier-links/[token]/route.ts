import { publicRoute } from "@/lib/server/http/route";
import { respondSupplierLink, viewSupplierLink } from "@/lib/server/services/supplier-links";
import { hitRateLimit } from "@/lib/server/rate-limit";
import { AppError } from "@stockai/shared";
import { hashLinkToken } from "@/lib/server/procurement/links";

export const runtime = "nodejs";
type P = { token: string };

/** No session: the link token is the credential. Rate limited per token. Same-origin required for writes. */
function limit(token: string) {
  if (hitRateLimit(`supplier-link:${hashLinkToken(token)}`, 60, 60 * 60 * 1000)) throw new AppError("RATE_LIMITED", "Too many attempts. Try again later.");
}

export const GET = publicRoute<P>(async ({ params }) => {
  limit(params.token);
  return { data: await viewSupplierLink(params.token) };
});

export const POST = publicRoute<P>(async ({ params, body, requestId }) => {
  limit(params.token);
  return { data: await respondSupplierLink(params.token, (body ?? {}) as { decision: unknown; note?: unknown }, requestId) };
});
