import { createHash, randomBytes } from "node:crypto";
import { getEnv } from "../env";
import { hasPermission, type StoreAccess } from "../permissions/access";

/** Tokens of the links for suppliers and the resolver: 256 random bits, base64url. Only the SHA-256 digest is stored. */
export function newLinkToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashLinkToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** The token is in the fragment (after "#"), which browsers never send to a server: it cannot appear in access logs. */
export function supplierLinkUrl(token: string): string {
  return `${new URL(getEnv().APP_URL).origin}/supplier#${token}`;
}

export function resolverLinkUrl(token: string): string {
  return `${new URL(getEnv().APP_URL).origin}/resolver#${token}`;
}

/** Links last 7 days unless the owner asks for less (hours, 1–168). */
export const LINK_DEFAULT_HOURS = 24 * 7;

/** The link the resolver can use now, for whoever may replace or revoke it. The token itself is never shown again. */
export function liveResolverLink(access: StoreAccess, d: { status: string; links: { expiresAt: Date; revokedAt: Date | null }[] }): { expiresAt: string } | null {
  const l = hasPermission(access, "treasury.manage") && d.status === "OPEN" ? d.links.find((x) => !x.revokedAt && x.expiresAt.getTime() > Date.now()) : undefined;
  return l ? { expiresAt: l.expiresAt.toISOString() } : null;
}
/** what liveResolverLink needs of a dispute */
export const LIVE_RESOLVER_LINK = { where: { revokedAt: null }, select: { expiresAt: true, revokedAt: true } } as const;
