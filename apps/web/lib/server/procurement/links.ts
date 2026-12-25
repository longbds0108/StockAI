import { createHash, randomBytes } from "node:crypto";
import { getEnv } from "../env";

/** Supplier link tokens: 256 random bits, base64url. Only the SHA-256 digest is stored. */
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

/** Links last 7 days unless the owner asks for less (hours, 1–168). */
export const LINK_DEFAULT_HOURS = 24 * 7;
