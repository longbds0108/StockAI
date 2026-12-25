import { hitIpRateLimit, hitRateLimit } from "@/lib/server/rate-limit";
import { publicRoute } from "@/lib/server/http/route";
import { hashLinkToken } from "@/lib/server/procurement/links";
import { respondSupplierLink, viewSupplierLink } from "@/lib/server/services/supplier-links";
import { AppError } from "@stockai/shared";

export const runtime = "nodejs";

/**
 * No session: the link token is the credential. It travels in the Authorization header, never in the URL: hosting
 * platforms log request paths and query strings, and a path token would be readable in those logs (ADR-004).
 * GET only reads. POST records the one answer; writes also require the app's own origin.
 */
const HOUR = 60 * 60 * 1000;
const PER_TOKEN = 60;
/** generous: many customers of a Vietnamese mobile network share one address */
const PER_IP = 300;

async function authorize(req: Request): Promise<string> {
  const m = /^Bearer ([A-Za-z0-9_-]{30,80})$/.exec(req.headers.get("authorization") ?? "");
  const limited = await hitIpRateLimit(req.headers, "supplier-link", PER_IP, HOUR);
  if (limited || (m && (await hitRateLimit(`supplier-link:${hashLinkToken(m[1]!)}`, PER_TOKEN, HOUR)))) {
    throw new AppError("RATE_LIMITED", "Too many attempts. Try again later.");
  }
  if (!m) throw new AppError("LINK_INVALID", "This link is not valid");
  return m[1]!;
}

export const GET = publicRoute(async ({ req }) => ({ data: await viewSupplierLink(await authorize(req)) }));

export const POST = publicRoute(async ({ req, body, requestId }) => ({
  data: await respondSupplierLink(await authorize(req), (body ?? {}) as { decision: unknown; note?: unknown }, requestId),
}));
