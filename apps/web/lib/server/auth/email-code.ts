import { cookies, headers } from "next/headers";
import { NextRequest } from "next/server";
import { getDb } from "../db";
import { getEnv } from "../env";
import { clearRateLimit, hitIpRateLimit, hitRateLimit } from "../rate-limit";
import { CODE_LIFE_S, handlers } from "./auth";
import { countedAs } from "./device";

/**
 * Sign-in with a six-digit code (ADR-009). A code is short, so guessing has to be hopeless: it lives ten minutes, only
 * the newest one of an address counts, and every try is counted before it is looked at: per client, and per address or,
 * on a device that signed in to the address before, per device (device.ts), so that a stranger cannot lock its owner out.
 */
const TRIES_PER_CODE = 5;
const TRIES_PER_DAY = 50;
/** which address this browser asked a code for; httpOnly, only for the sign-in pages */
export const LOGIN_EMAIL_COOKIE = "stockai_login_email";

export type CodeResult = "ok" | "wrong" | "too_many";

/**
 * Checks a code and, if it is right, signs this browser in. Auth.js compares the code and makes the session; its own
 * address for that is closed to the outside (see the auth route), so nobody can try codes past these limits.
 */
export async function signInWithCode(email: string, code: string): Promise<CodeResult> {
  const h = await headers();
  if (await hitIpRateLimit(h, "code", 30, 10 * 60 * 1000)) return "too_many";
  const by = await countedAs(email);
  if ((await hitRateLimit(`code:${by.key}`, TRIES_PER_CODE, CODE_LIFE_S * 1000)) || (await hitRateLimit(`code-day:${by.key}`, TRIES_PER_DAY, 24 * 60 * 60 * 1000))) {
    // a known device tried its own code too often: void now, even for the right answer. A stranger is only refused:
    // the code may be the one the owner is about to type on a known device
    if (by.known) await getDb().verificationToken.deleteMany({ where: { identifier: email } });
    return "too_many";
  }
  if (!/^\d{6}$/.test(code)) return "wrong";
  const url = new URL("/api/auth/callback/email", getEnv().APP_URL);
  url.search = new URLSearchParams({ email, token: code, callbackUrl: new URL("/app", getEnv().APP_URL).href }).toString();
  // no cookies go along: this always starts a new session of the address that proved itself
  const res = await handlers.GET(new NextRequest(url));
  const session = res.headers.getSetCookie().map(parseCookie).find((c) => c.name.endsWith("session-token") && c.value);
  if (!session) return "wrong";
  (await cookies()).set(session.name, session.value, {
    httpOnly: true, sameSite: "lax", path: "/", secure: session.name.startsWith("__Secure-"), ...(session.expires ? { expires: session.expires } : {}),
  });
  // only this browser's own count: the owner's success must not give a stranger new tries
  await clearRateLimit(`code:${by.key}`);
  return "ok";
}

function parseCookie(line: string) {
  const [pair = "", ...rest] = line.split(";");
  const at = pair.indexOf("=");
  const expires = rest.map((x) => x.trim()).find((x) => /^expires=/i.test(x));
  return { name: pair.slice(0, at).trim(), value: decodeURIComponent(pair.slice(at + 1)), expires: expires ? new Date(expires.slice(8)) : null };
}
