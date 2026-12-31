import { createHash, createHmac, randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { Actor } from "@/lib/server/auth/actor";

/** The link for the resolver ends by itself, can be taken back, and only the newest one works. */
const session = vi.hoisted(() => ({ actor: null as Actor | null }));
vi.mock("@/lib/server/auth/actor", () => ({ getActor: async () => session.actor }));

const linkRoute = await import("@/app/api/v1/stores/[storeId]/disputes/[disputeId]/resolver-link/route");
const caseRoute = await import("@/app/api/v1/resolver/route");
const { getDb } = await import("@/lib/server/db");
const { getEnv } = await import("@/lib/server/env");
const { requireStoreAccess } = await import("@/lib/server/permissions/access");
const { listDisputes, openDispute, resolveDispute } = await import("@/lib/server/services/disputes");
const orders = await import("@/lib/server/services/orders");
const quotes = await import("@/lib/server/services/quotes");
const { recordOwnerAnswer } = await import("@/lib/server/services/supplier-links");
const { createSupplier } = await import("@/lib/server/services/suppliers");
const { addMemberDirect, makeProduct, makeStore } = await import("./factories");

const ORIGIN = "http://localhost:3000";
const DAY = 86_400_000;
type Answer = { status: number; body: { data?: Record<string, unknown> & { url: string; expiresAt: string }; error?: { code: string } } };
const headers = () => ({ "content-type": "application/json", "idempotency-key": randomUUID(), origin: ORIGIN });

async function manage(method: "POST" | "DELETE", actor: Actor, s: { storeId: string; disputeId: string }): Promise<Answer> {
  session.actor = actor;
  const res = await linkRoute[method](new Request(`${ORIGIN}/x`, { method, headers: headers(), ...(method === "POST" ? { body: "{}" } : {}) }), { params: Promise.resolve(s) });
  return { status: res.status, body: await res.json() };
}
/** What the resolver's page does, without any session. */
async function open(token: string, method: "GET" | "POST" | "PUT" = "GET"): Promise<[number, string | undefined]> {
  session.actor = null;
  const body = method === "GET" ? {} : { body: JSON.stringify({ supplierAmountMinor: "1", reason: "Long enough to be a reason" }) };
  const res = await caseRoute[method](new Request(`${ORIGIN}/api/v1/resolver`, { method, headers: { ...headers(), authorization: `Bearer ${token}` }, ...body }), { params: Promise.resolve({}) });
  return [res.status, ((await res.json()) as Answer["body"]).error?.code];
}
const tokenOf = (a: Answer) => a.body.data!.url.split("#")[1]!;

async function disputed() {
  const { store, owner } = await makeStore();
  const access = await requireStoreAccess(owner, store.id, "order.approve");
  const product = await makeProduct(owner, store.id, { packSize: 1 });
  const supplierId = (await createSupplier(access, { name: "Nhà cung cấp A" })).id as string;
  const q = await quotes.createQuote(access, { supplierId, expiresAt: new Date(Date.now() + 30 * DAY).toISOString(), shippingFeeMinor: 0, lines: [{ productId: product.id, unitPriceMinor: 10_000, moqUnits: 1, leadDays: 2 }] });
  await quotes.confirmQuote(access, q.id, (await quotes.getQuote(access, q.id)).version);
  const draft = await orders.createOrder(access, { supplierId, quoteId: q.id, lines: [{ productId: product.id, qtyOrdered: 5 }] });
  const sent = await orders.submitOrder(access, draft.id, draft.version);
  await orders.approveOrder(access, sent.id, { revision: sent.revision, approvedHash: sent.contentHash });
  await recordOwnerAnswer(access, sent.id, { decision: "CONFIRMED", reference: "by phone" });
  const d = await openDispute(access, sent.id, { reason: "DAMAGED", description: "Crushed boxes" });
  return { owner, access, orderId: sent.id as string, at: { storeId: store.id, disputeId: d.id as string } };
}

describe("the link for the resolver", () => {
  it("is random, lasts seven days, and only its hash is stored", async () => {
    const s = await disputed();
    const a = await manage("POST", s.owner, s.at);
    const token = tokenOf(a);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Math.abs(Date.parse(a.body.data!.expiresAt) - Date.now() - 7 * DAY)).toBeLessThan(60_000);
    expect(await open(token)).toEqual([200, undefined]);
    expect(tokenOf(await manage("POST", s.owner, s.at))).not.toBe(token);

    expect(await getDb().resolverLink.count({ where: { tokenHash: createHash("sha256").update(token).digest("hex") } })).toBe(1);
    const tables = await getDb().$queryRaw<{ t: string }[]>`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`;
    for (const { t } of tables) {
      const [r] = await getDb().$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM "${t}" x WHERE position($1 in x::text) > 0`, token);
      expect([t, Number(r!.n)]).toEqual([t, 0]);
    }
  });

  it("the earlier kind, computed from the dispute, opens nothing any more", async () => {
    const s = await disputed();
    const old = Buffer.concat([Buffer.from(s.at.disputeId.replaceAll("-", ""), "hex"), createHmac("sha256", getEnv().AUTH_SECRET).update(`resolver-case|${s.at.disputeId}`).digest()]).toString("base64url");
    expect(await open(old)).toEqual([404, "LINK_INVALID"]);
  });

  it("ends when its time is over", async () => {
    const s = await disputed();
    const token = tokenOf(await manage("POST", s.owner, s.at));
    await getDb().resolverLink.updateMany({ where: { disputeId: s.at.disputeId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    for (const m of ["GET", "POST", "PUT"] as const) expect(await open(token, m), m).toEqual([410, "LINK_EXPIRED"]);
    expect((await listDisputes(s.access))[0]!.resolverLink).toBeNull();
  });

  it("can be taken back, which is written down", async () => {
    const s = await disputed();
    const token = tokenOf(await manage("POST", s.owner, s.at));
    expect((await listDisputes(s.access))[0]!.resolverLink).toMatchObject({ expiresAt: expect.any(String) });
    const gone = await manage("DELETE", s.owner, s.at);
    expect([gone.status, gone.body.data]).toEqual([200, { revoked: 1 }]);
    for (const m of ["GET", "POST", "PUT"] as const) expect(await open(token, m), m).toEqual([410, "LINK_REVOKED"]);
    expect((await listDisputes(s.access))[0]!.resolverLink).toBeNull();
    const log = await getDb().auditEvent.findMany({ where: { storeId: s.at.storeId, action: { startsWith: "resolver_link." } }, orderBy: { at: "asc" } });
    expect(log.map((x) => [x.action, x.actorId])).toEqual([["resolver_link.create", s.owner.userId], ["resolver_link.revoke", s.owner.userId]]);
    expect(JSON.stringify(log)).not.toContain(token);
  });

  it("a new one replaces the one before, also when several are asked for at once", async () => {
    const s = await disputed();
    const first = tokenOf(await manage("POST", s.owner, s.at));
    const second = tokenOf(await manage("POST", s.owner, s.at));
    expect(await open(first)).toEqual([410, "LINK_REVOKED"]);
    expect(await open(second)).toEqual([200, undefined]);
    await Promise.all([1, 2, 3].map(() => manage("POST", s.owner, s.at)));
    expect(await getDb().resolverLink.count({ where: { disputeId: s.at.disputeId, revokedAt: null } })).toBe(1);
  });

  it("stops with the dispute, and a closed dispute gets no new one", async () => {
    const s = await disputed();
    const token = tokenOf(await manage("POST", s.owner, s.at));
    await resolveDispute(s.access, s.at.disputeId, { resolutionNote: "Agreed by phone" });
    for (const m of ["GET", "POST", "PUT"] as const) expect(await open(token, m), m).toEqual([410, "LINK_REVOKED"]);
    const again = await manage("POST", s.owner, s.at);
    expect([again.status, again.body.error?.code]).toEqual([404, "NOT_FOUND"]);
  });

  it("only treasury.manage makes, revokes or sees it; another store finds nothing", async () => {
    const s = await disputed();
    const token = tokenOf(await manage("POST", s.owner, s.at));
    for (const role of ["MANAGER", "STAFF", "VIEWER"] as const) {
      const member = await addMemberDirect(s.at.storeId, role);
      for (const m of ["POST", "DELETE"] as const) expect((await manage(m, member, s.at)).status, `${role} ${m}`).toBe(403);
      const access = await requireStoreAccess(member, s.at.storeId, "order.read");
      expect((await listDisputes(access))[0]!.resolverLink).toBeNull();
      expect((await orders.getOrder(access, s.orderId)).disputes[0]!.resolverLink).toBeNull();
    }
    const other = await makeStore("Elsewhere");
    for (const m of ["POST", "DELETE"] as const) expect((await manage(m, other.owner, { storeId: other.store.id, disputeId: s.at.disputeId })).status).toBe(404);
    expect((await orders.getOrder(s.access, s.orderId)).disputes[0]!.resolverLink).not.toBeNull();
    expect(await open(token)).toEqual([200, undefined]);
  });
});
