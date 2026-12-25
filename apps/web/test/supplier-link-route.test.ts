import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { publicRoute } from "@/lib/server/http/route";

// the public route never reads a session; the auth module (next-auth) is not needed here
vi.mock("@/lib/server/auth/actor", () => ({ getActor: async () => null }));

/**
 * Public supplier link route: rate limits per token and per address (the link is the only credential) and the mapping of Prisma's
 * pool timeout (P2028) to a retryable BUSY response instead of an internal error (ADR-003).
 */
const ORIGIN = "http://localhost:3000";
const ctx = <P extends object>(params: P) => ({ params: Promise.resolve(params) });

type Link = typeof import("@/app/api/v1/supplier-links/route");
const get = (route: Link, token: string | null, headers: Record<string, string> = {}) =>
  route.GET(new Request(`${ORIGIN}/api/v1/supplier-links`, { headers: { origin: ORIGIN, ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } }), ctx({}));
const newToken = () => randomBytes(32).toString("base64url");

describe("supplier link route: rate limits shared by every instance", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("the 61st request for one token in an hour is refused with RATE_LIMITED, other tokens are unaffected", async () => {
    const token = newToken();
    const statuses: number[] = [];
    for (let i = 0; i < 61; i++) {
      // a second instance of the module has its own memory; the count must still be shared
      if (i === 30) vi.resetModules();
      const route = await import("@/app/api/v1/supplier-links/route");
      statuses.push((await get(route, token)).status);
    }
    expect(statuses.slice(0, 60).every((s) => s === 404)).toBe(true); // LINK_INVALID for an unknown token
    expect(statuses[60]).toBe(429);
    const route = await import("@/app/api/v1/supplier-links/route");
    expect((await get(route, newToken())).status).toBe(404);
  });

  it("guessing different tokens from one address is refused after 300 tries; another address is unaffected", async () => {
    vi.stubEnv("TRUST_PROXY_HEADERS", "true");
    const route = await import("@/app/api/v1/supplier-links/route");
    const ip = `203.0.113.${1 + Math.floor(Math.random() * 250)}`;
    const codes: number[] = [];
    for (let i = 0; i < 301; i++) codes.push((await get(route, newToken(), { "x-forwarded-for": ip })).status);
    expect(codes.slice(0, 300).every((s) => s === 404)).toBe(true);
    expect(codes[300]).toBe(429);
    expect((await get(route, newToken(), { "x-forwarded-for": "198.51.100.7" })).status).toBe(404);
  });

  it("a request without a well-formed token is refused, and a token in the URL is not read", async () => {
    const route = await import("@/app/api/v1/supplier-links/route");
    expect((await get(route, null)).status).toBe(404);
    const res = await route.GET(new Request(`${ORIGIN}/api/v1/supplier-links?token=${newToken()}`, { headers: { origin: ORIGIN } }), ctx({}));
    expect(res.status).toBe(404);
  });
});

describe("pool timeout is retryable, not an internal error", () => {
  it("a Prisma P2028 inside a handler becomes 503 BUSY with a request id", async () => {
    const handler = publicRoute(async () => {
      throw Object.assign(new Error("Transaction API error: Unable to start a transaction in the given time."), { code: "P2028" });
    });
    const res = await handler(new Request(`${ORIGIN}/api/v1/probe`, { headers: { origin: ORIGIN } }), ctx({}));
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: { code: string; requestId: string; message: string } };
    expect(body.error.code).toBe("BUSY");
    expect(body.error.requestId).toBeTruthy();
    expect(body.error.message).not.toMatch(/Transaction API error|P2028/);
  });
});
