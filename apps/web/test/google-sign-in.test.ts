import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * One address, two ways in (ADR-009): a code by email, and Google. The real Auth.js and the real database run here; only
 * the browser and Google's two addresses are doubles. Google is believed about an address it runs, and about no other.
 */
const browser = vi.hoisted(() => ({ jar: new Map<string, string>() }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ cookie: [...browser.jar].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("; ") }),
  cookies: async () => ({
    get: (name: string) => (browser.jar.has(name) ? { name, value: browser.jar.get(name)! } : undefined),
    set: (name: string, value: string) => void browser.jar.set(name, value),
  }),
}));

const authRoute = await import("@/app/api/auth/[...nextauth]/route");
const { devCodeFor } = await import("@/lib/server/auth/dev-mailbox");
const { signInWithCode } = await import("@/lib/server/auth/email-code");
const { getDb } = await import("@/lib/server/db");
const { resetEnvCacheForTests } = await import("@/lib/server/env");

const APP = "http://localhost:3000";
const key = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
type Claims = { sub: string; email: string; email_verified: boolean; hd?: string };
let claims: Claims;

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
function idToken() {
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iss: "https://accounts.google.com", aud: "test-client", iat: now, exp: now + 300, name: "Test Person", ...claims })}`;
  return `${body}.${sign("sha256", Buffer.from(body), key).toString("base64url")}`;
}

async function visit(method: "GET" | "POST", path: string, form?: Record<string, string>) {
  const cookie = [...browser.jar].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("; ");
  const res = await authRoute[method](new NextRequest(new URL(path, APP), { method, headers: { cookie, ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {}) }, ...(form ? { body: new URLSearchParams(form).toString() } : {}) }));
  for (const line of res.headers.getSetCookie()) {
    const pair = line.split(";")[0]!;
    browser.jar.set(pair.slice(0, pair.indexOf("=")), decodeURIComponent(pair.slice(pair.indexOf("=") + 1)));
  }
  return res;
}
const csrf = async () => (await (await visit("GET", "/api/auth/csrf")).json()).csrfToken as string;

/** A fresh browser goes through "Continue with Google". Answers who is signed in, or the error the sign-in page gets. */
async function withGoogle(c: Omit<Claims, "sub"> & { sub?: string }) {
  browser.jar = new Map();
  claims = { sub: randomUUID(), ...c };
  const start = await visit("POST", "/api/auth/signin/google", { csrfToken: await csrf(), callbackUrl: "/app" });
  const asked = new URL(start.headers.get("location")!);
  expect(asked.host).toBe("accounts.google.com");
  const state = asked.searchParams.get("state");
  const back = await visit("GET", `/api/auth/callback/google?code=abc${state ? `&state=${encodeURIComponent(state)}` : ""}`);
  const to = new URL(back.headers.get("location")!, APP);
  const session = (await (await visit("GET", "/api/auth/session")).json()) as { user?: { id: string } } | null;
  return { userId: session?.user?.id ?? null, error: to.searchParams.get("error"), page: to.pathname };
}
/** the same person, earlier, with a code from the mailbox */
async function signedUpByCode(email: string) {
  browser.jar = new Map();
  await visit("POST", "/api/auth/signin/email", { csrfToken: await csrf(), email, callbackUrl: "/app" });
  expect(await signInWithCode(email, devCodeFor(email)!.code)).toBe("ok");
  return (await getDb().user.findUniqueOrThrow({ where: { email } })).id;
}

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubEnv("GOOGLE_CLIENT_ID", "test-client");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "test-secret");
  resetEnvCacheForTests();
  const google = { issuer: "https://accounts.google.com", authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth", token_endpoint: "https://oauth2.googleapis.com/token", userinfo_endpoint: "https://openidconnect.googleapis.com/v1/userinfo", jwks_uri: "https://www.googleapis.com/oauth2/v3/certs" };
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.includes("/.well-known/openid-configuration")) return Response.json(google);
    if (url === google.token_endpoint) return Response.json({ access_token: "x", token_type: "Bearer", expires_in: 300, id_token: idToken() });
    throw new Error(`not expected here: ${url}`);
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetEnvCacheForTests();
});

describe("Google sign-in and an address that is already known", () => {
  it("a new person comes in, and comes back to the same account", async () => {
    const who = { sub: randomUUID(), email: `new-${randomUUID()}@gmail.com`, email_verified: true };
    const first = await withGoogle(who);
    expect(first).toMatchObject({ userId: expect.any(String), error: null });
    expect(await withGoogle(who)).toMatchObject({ userId: first.userId, error: null });
  });

  it("who signed in with a code first can use Google for the same Gmail address", async () => {
    const email = `both-${randomUUID()}@gmail.com`;
    const id = await signedUpByCode(email);
    expect(await withGoogle({ email, email_verified: true })).toMatchObject({ userId: id, error: null });
  });

  it("the same for an address of a Google Workspace domain", async () => {
    const email = `work-${randomUUID()}@shop.test`;
    const id = await signedUpByCode(email);
    expect(await withGoogle({ email, email_verified: true, hd: "shop.test" })).toMatchObject({ userId: id, error: null });
  });

  it("an address somebody typed into their store, and nobody ever used, keeps nobody out", async () => {
    const email = `typed-${randomUUID()}@shop.test`;
    const { id } = await getDb().user.create({ data: { email } });
    expect(await withGoogle({ email, email_verified: true })).toMatchObject({ userId: id, error: null });
  });

  it("Google does not run this address: the account is not opened, and the page says to use the code", async () => {
    const email = `other-${randomUUID()}@shop.test`;
    await signedUpByCode(email);
    expect(await withGoogle({ email, email_verified: true })).toEqual({ userId: null, error: "GoogleUseCode", page: "/login" });
    expect(await getDb().account.count({ where: { user: { email } } })).toBe(0);
  });

  it("an address Google did not check opens nothing, known or not", async () => {
    const known = `unchecked-${randomUUID()}@gmail.com`;
    await signedUpByCode(known);
    for (const email of [known, `unchecked-${randomUUID()}@gmail.com`]) {
      expect(await withGoogle({ email, email_verified: false })).toMatchObject({ userId: null, error: "AccessDenied" });
    }
  });

  it("a second Google account with the same address does not get into the first one's account", async () => {
    const email = `twice-${randomUUID()}@gmail.com`;
    await withGoogle({ email, email_verified: true });
    expect(await withGoogle({ email, email_verified: true })).toMatchObject({ userId: null, error: "GoogleUseCode" });
  });
});
