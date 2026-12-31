import { createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { getEnv } from "../env";

/**
 * Device cookie (ADR-009). Limits on sign-in codes are counted per address, so a stranger who only knows the address
 * could use them up and lock its owner out. A browser that has signed in to an address before is counted by itself.
 * The cookie proves that and nothing else: it signs nobody in, and a code is still needed every time.
 *
 * Value: <random device id>.<end, seconds>.<HMAC over id, end and address>. The address itself is not in it.
 */
export const DEVICE_COOKIE = "stockai_device";
/** longer than a session (30 days), so that the browser is still known when it has to sign in again */
const LIFE_S = 90 * 24 * 60 * 60;

/** the same form as Auth.js keeps an address in (normalizeIdentifier in auth.ts) */
const normal = (email: string) => email.trim().toLowerCase();

function macOf(id: string, end: string, email: string): Buffer {
  const key = hkdfSync("sha256", getEnv().AUTH_SECRET, "", "stockai device cookie v1", 32);
  return createHmac("sha256", Buffer.from(key)).update(`${id}|${end}|${normal(email)}`).digest();
}

/** The id of this device if the cookie is genuine, in date and was given for this address; null for a stranger. */
function deviceIdOf(value: string | undefined, email: string): string | null {
  const m = /^([A-Za-z0-9_-]{22})\.(\d{1,12})\.([A-Za-z0-9_-]{43})$/.exec(value ?? "");
  if (!m) return null;
  const [, id, end, mac] = m as unknown as [string, string, string, string];
  if (!timingSafeEqual(Buffer.from(mac, "base64url"), macOf(id, end, email))) return null;
  return Number(end) * 1000 > Date.now() ? id : null;
}

/** Whom a try or a request for a code is counted for: this known device, or everybody else who names the address. */
export async function countedAs(email: string): Promise<{ known: boolean; key: string }> {
  const id = deviceIdOf((await cookies()).get(DEVICE_COOKIE)?.value, email);
  return id ? { known: true, key: `device:${id}` } : { known: false, key: email };
}

/** Called after every successful sign-in. A device that is already known keeps its id, and with it its counters. */
export async function rememberDevice(email: string): Promise<void> {
  const jar = await cookies();
  const id = deviceIdOf(jar.get(DEVICE_COOKIE)?.value, email) ?? randomBytes(16).toString("base64url");
  const end = String(Math.floor(Date.now() / 1000) + LIFE_S);
  jar.set(DEVICE_COOKIE, `${id}.${end}.${macOf(id, end, email).toString("base64url")}`, {
    httpOnly: true, sameSite: "lax", path: "/", maxAge: LIFE_S, secure: getEnv().APP_URL.startsWith("https:"),
  });
}
