import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/lib/server/auth/actor";

const session = vi.hoisted(() => ({ actor: null as Actor | null }));
vi.mock("@/lib/server/auth/actor", () => ({ getActor: async () => session.actor }));

const storesRoute = await import("@/app/api/v1/stores/route");
const storeRoute = await import("@/app/api/v1/stores/[storeId]/route");
const productsRoute = await import("@/app/api/v1/stores/[storeId]/products/route");
const productRoute = await import("@/app/api/v1/stores/[storeId]/products/[productId]/route");
const { getDb } = await import("@/lib/server/db");
const { makeStore, makeUser, addMemberDirect } = await import("./factories");

const ORIGIN = "http://localhost:3000";
const ctx = <P extends object>(params: P) => ({ params: Promise.resolve(params) });

function req(method: string, path: string, opts: { body?: unknown; key?: string | null; origin?: string | null; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...opts.headers };
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  if (opts.key !== null && method !== "GET") headers["idempotency-key"] = opts.key ?? randomUUID();
  if (opts.origin !== null) headers.origin = opts.origin ?? ORIGIN;
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
}

const storeBody = { name: "Tiệm tạp hóa Minh An", category: "GROCERY" };

beforeEach(() => {
  session.actor = null;
});

describe("API envelope and guards", () => {
  it("rejects anonymous requests with 401 and a request id", async () => {
    const res = await storesRoute.GET(req("GET", "/api/v1/stores"), ctx({}));
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error.code).toBe("UNAUTHENTICATED");
    expect(body.error.requestId).toBe(res.headers.get("x-request-id"));
  });

  it("rejects cross-site writes (CSRF) before touching the session", async () => {
    session.actor = await makeUser();
    const res = await storesRoute.POST(req("POST", "/api/v1/stores", { body: storeBody, origin: "https://evil.example" }), ctx({}));
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("CSRF_REJECTED");
    const res2 = await storesRoute.POST(
      req("POST", "/api/v1/stores", { body: storeBody, origin: null, headers: { "sec-fetch-site": "cross-site" } }),
      ctx({}),
    );
    expect(res2.status).toBe(403);
  });

  it("requires a UUID Idempotency-Key on writes", async () => {
    session.actor = await makeUser();
    const missing = await storesRoute.POST(req("POST", "/api/v1/stores", { body: storeBody, key: null }), ctx({}));
    expect(missing.status).toBe(400);
    expect((await missing.json()).error.code).toBe("IDEMPOTENCY_KEY_REQUIRED");
    const bad = await storesRoute.POST(req("POST", "/api/v1/stores", { body: storeBody, key: "abc" }), ctx({}));
    expect(bad.status).toBe(400);
  });

  it("replays the same response for a repeated key and creates only one store", async () => {
    session.actor = await makeUser();
    const key = randomUUID();
    const first = await storesRoute.POST(req("POST", "/api/v1/stores", { body: storeBody, key }), ctx({}));
    const second = await storesRoute.POST(req("POST", "/api/v1/stores", { body: storeBody, key }), ctx({}));
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.headers.get("idempotency-replayed")).toBe("true");
    const a = await first.json();
    const b = await second.json();
    expect(b.data.id).toBe(a.data.id);
    expect(await getDb().store.count({ where: { ownerUserId: session.actor.userId } })).toBe(1);
  });

  it("rejects reusing a key for a different payload", async () => {
    session.actor = await makeUser();
    const key = randomUUID();
    await storesRoute.POST(req("POST", "/api/v1/stores", { body: storeBody, key }), ctx({}));
    const res = await storesRoute.POST(req("POST", "/api/v1/stores", { body: { ...storeBody, name: "Other" }, key }), ctx({}));
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("IDEMPOTENCY_CONFLICT");
  });

  it("returns 422 with field details and never leaks internals", async () => {
    session.actor = await makeUser();
    const res = await storesRoute.POST(req("POST", "/api/v1/stores", { body: { name: "", category: "CASINO" } }), ctx({}));
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error.code).toBe("VALIDATION_FAILED");
    expect(body.error.details.map((d: { path: string }) => d.path).sort()).toEqual(["category", "name"]);
    expect(JSON.stringify(body)).not.toMatch(/stack|prisma|at \//i);
  });

  it("keeps Arc Testnet stores behind the feature flag", async () => {
    session.actor = await makeUser();
    const res = await storesRoute.POST(req("POST", "/api/v1/stores", { body: { ...storeBody, mode: "ARC_TESTNET" } }), ctx({}));
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("FEATURE_DISABLED");
  });
});

describe("tenant routes over HTTP", () => {
  it("another tenant gets 404 for store, products and product by id", async () => {
    const a = await makeStore();
    const b = await makeStore();
    session.actor = b.owner;
    const created = await productsRoute.POST(
      req("POST", `/api/v1/stores/${b.store.id}/products`, { body: { sku: "SECRET-1", name: "B only", baseUnit: "cái" } }),
      ctx({ storeId: b.store.id }),
    );
    expect(created.status).toBe(201);
    const product = (await created.json()).data;

    session.actor = a.owner;
    const s = await storeRoute.GET(req("GET", `/api/v1/stores/${b.store.id}`), ctx({ storeId: b.store.id }));
    const l = await productsRoute.GET(req("GET", `/api/v1/stores/${b.store.id}/products`), ctx({ storeId: b.store.id }));
    const g = await productRoute.GET(
      req("GET", `/api/v1/stores/${b.store.id}/products/${product.id}`),
      ctx({ storeId: b.store.id, productId: product.id }),
    );
    // Using their own store id with the foreign product id must not work either.
    const g2 = await productRoute.GET(
      req("GET", `/api/v1/stores/${a.store.id}/products/${product.id}`),
      ctx({ storeId: a.store.id, productId: product.id }),
    );
    expect([s.status, l.status, g.status, g2.status]).toEqual([404, 404, 404, 404]);
  });

  it("staff cannot PATCH a product; owner can with If-Match", async () => {
    const { store, owner } = await makeStore();
    const staff = await addMemberDirect(store.id, "STAFF");
    session.actor = owner;
    const created = await productsRoute.POST(
      req("POST", `/api/v1/stores/${store.id}/products`, { body: { sku: "P-1", name: "Sữa tươi 1L", baseUnit: "hộp", priceMinor: "32000" } }),
      ctx({ storeId: store.id }),
    );
    const p = (await created.json()).data;
    expect(p.priceMinor).toBe("32000");

    session.actor = staff;
    const denied = await productRoute.PATCH(
      req("PATCH", `/api/v1/stores/${store.id}/products/${p.id}`, { body: { name: "x" }, headers: { "if-match": "1" } }),
      ctx({ storeId: store.id, productId: p.id }),
    );
    expect(denied.status).toBe(403);

    session.actor = owner;
    const noVersion = await productRoute.PATCH(
      req("PATCH", `/api/v1/stores/${store.id}/products/${p.id}`, { body: { name: "x" } }),
      ctx({ storeId: store.id, productId: p.id }),
    );
    expect(noVersion.status).toBe(400);
    const ok = await productRoute.PATCH(
      req("PATCH", `/api/v1/stores/${store.id}/products/${p.id}`, { body: { name: "Sữa tươi TH 1L" }, headers: { "if-match": "1" } }),
      ctx({ storeId: store.id, productId: p.id }),
    );
    expect(ok.status).toBe(200);
    expect((await ok.json()).data.version).toBe(2);
    const stale = await productRoute.PATCH(
      req("PATCH", `/api/v1/stores/${store.id}/products/${p.id}`, { body: { name: "again" }, headers: { "if-match": "1" } }),
      ctx({ storeId: store.id, productId: p.id }),
    );
    expect(stale.status).toBe(409);
    expect((await stale.json()).error.code).toBe("VERSION_CONFLICT");
  });

  it("paginates with a cursor and caps the limit at 100", async () => {
    const { store, owner } = await makeStore();
    session.actor = owner;
    for (let i = 0; i < 3; i++) {
      await productsRoute.POST(
        req("POST", `/api/v1/stores/${store.id}/products`, { body: { sku: `PG-${i}`, name: `Item ${i}`, baseUnit: "cái" } }),
        ctx({ storeId: store.id }),
      );
    }
    const p1 = await (await productsRoute.GET(req("GET", `/api/v1/stores/${store.id}/products?limit=2`), ctx({ storeId: store.id }))).json();
    expect(p1.data).toHaveLength(2);
    expect(p1.meta.nextCursor).toBeTruthy();
    const p2 = await (
      await productsRoute.GET(req("GET", `/api/v1/stores/${store.id}/products?limit=2&cursor=${p1.meta.nextCursor}`), ctx({ storeId: store.id }))
    ).json();
    expect(p2.data).toHaveLength(1);
    expect(p2.meta.nextCursor).toBeNull();
    const tooMany = await productsRoute.GET(req("GET", `/api/v1/stores/${store.id}/products?limit=500`), ctx({ storeId: store.id }));
    expect(tooMany.status).toBe(422);
  });
});
