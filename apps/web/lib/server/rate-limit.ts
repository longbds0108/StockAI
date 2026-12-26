import { createHash, createHmac } from "node:crypto";
import { getDb } from "./db";
import { getEnv } from "./env";

/**
 * Fixed-window rate limits in PostgreSQL, so every web instance shares the same counters (ADR-004). One upsert on a
 * primary key per check. Keys are hashed: the table never holds an email address, an IP address or a link token.
 * Returns true when the call is over the limit. Do not call it inside another transaction: a rollback would also
 * undo the count.
 */
export async function hitRateLimit(key: string, limit: number, windowMs: number): Promise<boolean> {
  const keyHash = createHash("sha256").update(key).digest("hex");
  const rows = await getDb().$queryRaw<{ count: number }[]>`
    INSERT INTO rate_limits AS r (key_hash, count, reset_at)
    VALUES (${keyHash}, 1, now() + (${windowMs}::int * interval '1 millisecond'))
    ON CONFLICT (key_hash) DO UPDATE SET
      count = CASE WHEN r.reset_at <= now() THEN 1 ELSE LEAST(r.count + 1, 1000000) END,
      reset_at = CASE WHEN r.reset_at <= now() THEN excluded.reset_at ELSE r.reset_at END
    RETURNING count`;
  return (rows[0]?.count ?? 1) > limit;
}

/** Forgets a count, for example after the right code was entered. */
export async function clearRateLimit(key: string): Promise<void> {
  await getDb().rateLimit.deleteMany({ where: { keyHash: createHash("sha256").update(key).digest("hex") } });
}

/**
 * Client address for rate limits, or null when it cannot be trusted. X-Forwarded-For is client-controlled unless a
 * proxy overwrites it: Vercel does. Elsewhere set TRUST_PROXY_HEADERS=true only behind a proxy that does the same.
 */
export function clientIp(headers: Headers): string | null {
  if (process.env.VERCEL !== "1" && process.env.TRUST_PROXY_HEADERS !== "true") return null;
  const raw = (headers.get("x-forwarded-for") ?? "").split(",")[0]!.trim();
  if (!raw || raw.length > 45 || !/^[0-9a-fA-F.:]+$/.test(raw)) return null;
  // one IPv6 customer usually has a whole /64
  return raw.includes(":") && !raw.includes(".") ? `${expandV6(raw).slice(0, 4).join(":")}::/64` : raw;
}

function expandV6(ip: string): string[] {
  const [head = "", tail] = ip.toLowerCase().split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const fill = tail === undefined ? [] : Array<string>(Math.max(0, 8 - h.length - t.length)).fill("0");
  return [...h, ...fill, ...t].map((x) => x.replace(/^0+(?=.)/, ""));
}

/** Limit by client address. Without a trusted address there is nothing to count by, and the call is not limited here. */
export async function hitIpRateLimit(headers: Headers, scope: string, limit: number, windowMs: number): Promise<boolean> {
  const ip = clientIp(headers);
  if (!ip) return false;
  // keyed hash: an address space is small enough to reverse a plain SHA-256
  const id = createHmac("sha256", getEnv().AUTH_SECRET).update(ip).digest("hex");
  return hitRateLimit(`ip:${scope}:${id}`, limit, windowMs);
}
