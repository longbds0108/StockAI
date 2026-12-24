import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { publicRoute } from "@/lib/server/http/route";

// the public route never reads a session; the auth module (next-auth) is not needed here
vi.mock("@/lib/server/auth/actor", () => ({ getActor: async () => null }));

/**
 * Public supplier link route: rate limit per token (the link is the only credential) and the mapping of Prisma's
 * pool timeout (P2028) to a retryable BUSY response instead of an internal error (ADR-003).
 */
const ORIGIN = "http://localhost:3000";
const ctx = <P extends object>(params: P) => ({ params: Promise.resolve(params) });

describe("supplier link route: rate limit per token", () => {
  it("the 61st request for one token in an hour is refused with RATE_LIMITED, other tokens are unaffected", async () => {
    const route = await import("@/app/api/v1/supplier-links/[token]/route");
    const token = randomBytes(32).toString("base64url");
    const statuses: number[] = [];
    for (let i = 0; i < 61; i++) {
      const res = await route.GET(new Request(`${ORIGIN}/api/v1/supplier-links/${token}`, { headers: { origin: ORIGIN } }), ctx({ token }));
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 60).every((s) => s === 404)).toBe(true); // LINK_INVALID for an unknown token
    expect(statuses[60]).toBe(429);
    const other = randomBytes(32).toString("base64url");
    const fresh = await route.GET(new Request(`${ORIGIN}/api/v1/supplier-links/${other}`, { headers: { origin: ORIGIN } }), ctx({ token: other }));
    expect(fresh.status).toBe(404);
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
