import { AppError } from "@stockai/shared";
import { hashLinkToken } from "../procurement/links";
import { hitIpRateLimit, hitRateLimit } from "../rate-limit";

/**
 * No session: the link token is the credential. It travels in the Authorization header, never in the URL: hosting
 * platforms log request paths and query strings, and a path token would be readable in those logs (ADR-004).
 * GET only reads. POST records the one answer; writes also require the app's own origin.
 */
const HOUR = 60 * 60 * 1000;
const PER_TOKEN = 60;
/** generous: many customers of a Vietnamese mobile network share one address */
const PER_IP = 300;

export async function authorizeLink(req: Request): Promise<string> {
  const m = /^Bearer ([A-Za-z0-9_-]{30,80})$/.exec(req.headers.get("authorization") ?? "");
  const limited = await hitIpRateLimit(req.headers, "supplier-link", PER_IP, HOUR);
  if (limited || (m && (await hitRateLimit(`supplier-link:${hashLinkToken(m[1]!)}`, PER_TOKEN, HOUR)))) {
    throw new AppError("RATE_LIMITED", "Too many attempts. Try again later.");
  }
  if (!m) throw new AppError("LINK_INVALID", "This link is not valid");
  return m[1]!;
}
