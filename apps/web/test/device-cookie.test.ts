import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A stranger who only knows an email address must not be able to lock its owner out (ADR-009). The real Auth.js and the
 * real database run here; only the browser (its headers and its cookies) is a double.
 */
type Saved = { value: string; options: Record<string, unknown> };
const browser = vi.hoisted(() => ({ jar: new Map<string, { value: string; options: Record<string, unknown> }>() }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ cookie: [...browser.jar].map(([k, v]) => `${k}=${encodeURIComponent(v.value)}`).join("; ") }),
  cookies: async () => ({
    get: (name: string) => (browser.jar.has(name) ? { name, value: browser.jar.get(name)!.value } : undefined),
    set: (name: string, value: string, options: Record<string, unknown> = {}) => void browser.jar.set(name, { value, options }),
  }),
}));

const authRoute = await import("@/app/api/auth/[...nextauth]/route");
const { CODE_LIFE_S } = await import("@/lib/server/auth/auth");
const { devCodeFor } = await import("@/lib/server/auth/dev-mailbox");
const { signInWithCode } = await import("@/lib/server/auth/email-code");
const { getDb } = await import("@/lib/server/db");
const { resetEnvCacheForTests } = await import("@/lib/server/env");

const APP = "http://localhost:3000";
const DEVICE = "stockai_device";
const inBrowser = (jar: Map<string, Saved>) => (browser.jar = jar);
const newBrowser = () => new Map<string, Saved>();
const newEmail = () => `owner-${randomUUID()}@test.local`;
const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, "0");
const counter = (key: string) => ({ keyHash: createHash("sha256").update(key).digest("hex") });
/** ten minutes pass for the short counters; the counters of the day stay */
const tenMinutesLater = (email: string) => getDb().rateLimit.deleteMany({ where: { OR: [counter(`code:${email}`), counter(`magic:${email}`)] } });

/** What the browser does to a route of Auth.js: its cookies go along, and what the answer sets is kept. */
async function visit(method: "GET" | "POST", path: string, form?: Record<string, string>) {
  const cookie = [...browser.jar].map(([k, v]) => `${k}=${encodeURIComponent(v.value)}`).join("; ");
  const req = new NextRequest(new URL(path, APP), { method, headers: { cookie, ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {}) }, ...(form ? { body: new URLSearchParams(form).toString() } : {}) });
  const res = await authRoute[method](req);
  for (const line of res.headers.getSetCookie()) {
    const pair = line.split(";")[0]!;
    browser.jar.set(pair.slice(0, pair.indexOf("=")), { value: decodeURIComponent(pair.slice(pair.indexOf("=") + 1)), options: {} });
  }
  return res;
}
const csrf = async () => (await (await visit("GET", "/api/auth/csrf")).json()).csrfToken as string;

/** Asks for a code the way anybody can, also without the sign-in page. True when one was sent. */
async function ask(email: string): Promise<boolean> {
  const res = await visit("POST", "/api/auth/signin/email", { csrfToken: await csrf(), email, callbackUrl: "/app" });
  return new URL(res.headers.get("location")!, APP).pathname.endsWith("/verify-request");
}
const codeOf = (email: string) => devCodeFor(email)!.code;
async function signedInDevice(email: string) {
  const jar = inBrowser(newBrowser());
  expect(await ask(email)).toBe(true);
  expect(await signInWithCode(email, codeOf(email))).toBe("ok");
  await tenMinutesLater(email);
  return jar;
}

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  resetEnvCacheForTests();
});

describe("a stranger cannot lock an owner out", () => {
  it("wrong codes from a stranger, 5 in ten minutes and 50 in a day, leave a known device its own tries and its code", async () => {
    const email = newEmail();
    const home = await signedInDevice(email);

    inBrowser(home);
    expect(await ask(email)).toBe(true);
    const code = codeOf(email);
    inBrowser(newBrowser());
    // the sign-in above was one try of the day by a browser nobody knew
    for (let i = 0; i < 49; i++) {
      if (i % 5 === 0) await tenMinutesLater(email);
      expect(await signInWithCode(email, wrong(code)), `try ${i + 1}`).toBe("wrong");
    }
    await tenMinutesLater(email);
    // no more guesses for a stranger today than before, not even with the right code
    expect(await signInWithCode(email, wrong(code))).toBe("too_many");
    expect(await signInWithCode(email, code)).toBe("too_many");

    inBrowser(home);
    expect(await signInWithCode(email, code)).toBe("ok");
    // the owner's success gives the stranger nothing back
    inBrowser(newBrowser());
    await tenMinutesLater(email);
    expect(await signInWithCode(email, wrong(code))).toBe("too_many");
  });

  it("requests for codes: a stranger who used them up replaces no code, and a known device still gets one", async () => {
    const email = newEmail();
    const home = await signedInDevice(email);
    const stranger = inBrowser(newBrowser());
    for (let i = 0; i < 5; i++) expect(await ask(email)).toBe(true);
    expect(await ask(email)).toBe(false);

    inBrowser(home);
    expect(await ask(email)).toBe(true);
    const code = codeOf(email);
    inBrowser(stranger);
    expect(await ask(email)).toBe(false);
    inBrowser(home);
    expect(await signInWithCode(email, code)).toBe("ok");
  });

  it("a known device is limited too: 5 tries for a code, 50 in a day, 5 codes in ten minutes", async () => {
    const email = newEmail();
    const home = await signedInDevice(email);
    expect(await ask(email)).toBe(true);
    const code = codeOf(email);
    for (let i = 0; i < 5; i++) expect(await signInWithCode(email, wrong(code))).toBe("wrong");
    expect(await signInWithCode(email, code)).toBe("too_many");
    for (let i = 0; i < 4; i++) expect(await ask(email)).toBe(true);
    expect(await ask(email)).toBe(false);

    // signing in again on the same device keeps its count of the day: it is the same device, with a longer life
    const id = home.get(DEVICE)!.value.split(".")[0]!;
    const ofDevice = [counter(`code:device:${id}`), counter(`magic:device:${id}`)];
    await getDb().rateLimit.deleteMany({ where: { OR: ofDevice } });
    expect(await ask(email)).toBe(true);
    expect(await signInWithCode(email, codeOf(email))).toBe("ok");
    expect(home.get(DEVICE)!.value.split(".")[0]).toBe(id);
    // 5 wrong, 1 refused before the day was counted, 1 right: 6 of this device's 50 are gone
    for (let i = 0; i < 44; i++) {
      if (i % 5 === 0) await getDb().rateLimit.deleteMany({ where: { OR: ofDevice } });
      expect(await signInWithCode(email, "000000"), `try ${i + 1}`).toBe("wrong");
    }
    await getDb().rateLimit.deleteMany({ where: { OR: ofDevice } });
    expect(await signInWithCode(email, "000000")).toBe("too_many");
  });
});

describe("the device cookie", () => {
  /** the shared tries are used up; only a known device gets its answer looked at */
  async function isKnown(email: string, cookie: string | undefined) {
    inBrowser(newBrowser());
    await getDb().rateLimit.upsert({ where: counter(`code:${email}`), create: { ...counter(`code:${email}`), count: 5, resetAt: new Date(Date.now() + 600_000) }, update: { count: 5, resetAt: new Date(Date.now() + 600_000) } });
    if (cookie !== undefined) browser.jar.set(DEVICE, { value: cookie, options: {} });
    return (await signInWithCode(email, "000000")) === "wrong";
  }

  it("counts only when it is genuine, in date and made for this very address", async () => {
    const email = newEmail();
    const value = (await signedInDevice(email)).get(DEVICE)!.value;
    expect(await isKnown(email, value)).toBe(true);
    expect(await isKnown(email, undefined)).toBe(false);

    const [id, until, mac] = value.split(".") as [string, string, string];
    const forged = [
      "", "x", "..", `${id}.${until}`, `${value}.x`,
      `${id.replace(/^./, (c) => (c === "A" ? "B" : "A"))}.${until}.${mac}`,
      `${id}.${Number(until) + 1}.${mac}`,
      `${id}.${until}.${mac.replace(/^./, (c) => (c === "A" ? "B" : "A"))}`,
      `${id}.${until}.`,
    ];
    for (const f of forged) expect(await isKnown(email, f), f).toBe(false);

    const other = newEmail();
    expect(await isKnown(other, value)).toBe(false);
    await tenMinutesLater(other);
    expect(await isKnown(email, (await signedInDevice(other)).get(DEVICE)!.value)).toBe(false);

    vi.useFakeTimers({ toFake: ["Date"], now: Number(until) * 1000 + 1000 });
    expect(await isKnown(email, value)).toBe(false);
    vi.useRealTimers();

    vi.stubEnv("AUTH_SECRET", "another-secret-another-secret-another-0000");
    resetEnvCacheForTests();
    expect(await isKnown(email, value)).toBe(false);
  });

  it("is httpOnly, Lax, dated, Secure on https only, and says nothing about the address", async () => {
    const email = newEmail();
    const set = (await signedInDevice(email)).get(DEVICE)!;
    expect(set.options).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/", secure: false });
    expect(set.options.maxAge).toBeGreaterThan(CODE_LIFE_S);
    expect(set.value).not.toContain("@");
    expect(Buffer.from(set.value.split(".")[2]!, "base64url")).toHaveLength(32);

    const { rememberDevice } = await import("@/lib/server/auth/device");
    vi.stubEnv("APP_URL", "https://stockai.example");
    resetEnvCacheForTests();
    inBrowser(newBrowser());
    await rememberDevice(email);
    expect(browser.jar.get(DEVICE)!.options.secure).toBe(true);
  });

  it("a wrong code gives none, and the address where Auth.js takes codes stays closed", async () => {
    const email = newEmail();
    inBrowser(newBrowser());
    expect(await ask(email)).toBe(true);
    expect(await signInWithCode(email, wrong(codeOf(email)))).toBe("wrong");
    expect((await visit("GET", `/api/auth/callback/email?${new URLSearchParams({ email, token: codeOf(email), callbackUrl: "/app" })}`)).status).toBe(404);
    expect(browser.jar.has(DEVICE)).toBe(false);
  });

  it("is also given after a sign-in with Google (Google's servers are a double here)", async () => {
    vi.stubEnv("GOOGLE_CLIENT_ID", "test-client");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "test-client-secret");
    resetEnvCacheForTests();
    const email = newEmail();
    const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const b64 = (x: unknown) => Buffer.from(JSON.stringify(x)).toString("base64url");
    const issuer = "https://accounts.google.com";
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.endsWith("/.well-known/openid-configuration")) {
        return Response.json({ issuer, authorization_endpoint: `${issuer}/o/oauth2/v2/auth`, token_endpoint: "https://oauth2.googleapis.com/token", userinfo_endpoint: "https://openidconnect.googleapis.com/v1/userinfo", jwks_uri: "https://www.googleapis.com/oauth2/v3/certs", id_token_signing_alg_values_supported: ["RS256"], code_challenge_methods_supported: ["S256"] });
      }
      if (url.endsWith("/token")) {
        const now = Math.floor(Date.now() / 1000);
        const body = `${b64({ alg: "RS256", kid: "k" })}.${b64({ iss: issuer, aud: "test-client", sub: randomUUID(), email, email_verified: true, name: "Test", iat: now, exp: now + 600 })}`;
        return Response.json({ access_token: "a", token_type: "Bearer", expires_in: 600, id_token: `${body}.${sign("RSA-SHA256", Buffer.from(body), privateKey).toString("base64url")}` });
      }
      if (url.endsWith("/certs")) return Response.json({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "k", alg: "RS256", use: "sig" }] });
      throw new Error(`unexpected request to ${url}`);
    });

    const home = inBrowser(newBrowser());
    const go = await visit("POST", "/api/auth/signin/google", { csrfToken: await csrf(), callbackUrl: "/app" });
    const state = new URL(go.headers.get("location")!).searchParams.get("state");
    await visit("GET", `/api/auth/callback/google?${new URLSearchParams({ code: "c", ...(state ? { state } : {}) })}`);
    expect([...home.keys()].some((k) => k.endsWith("session-token"))).toBe(true);
    expect(await isKnown(email, home.get(DEVICE)?.value)).toBe(true);
  });
});
