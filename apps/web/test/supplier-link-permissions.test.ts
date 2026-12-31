import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { Actor } from "@/lib/server/auth/actor";

/** Whoever holds the supplier's link answers as the supplier, so only roles that may record that answer get a link. */
const session = vi.hoisted(() => ({ actor: null as Actor | null }));
vi.mock("@/lib/server/auth/actor", () => ({ getActor: async () => session.actor }));

const route = await import("@/app/api/v1/stores/[storeId]/orders/[orderId]/supplier-link/route");
const { getDb } = await import("@/lib/server/db");
const { requireStoreAccess } = await import("@/lib/server/permissions/access");
const orders = await import("@/lib/server/services/orders");
const { mayDo } = await import("@/lib/server/services/next-actions");
const quotes = await import("@/lib/server/services/quotes");
const { createSupplier } = await import("@/lib/server/services/suppliers");
const { addMemberDirect, makeProduct, makeStore } = await import("./factories");

const ORIGIN = "http://localhost:3000";
const call = async (method: "POST" | "DELETE", actor: Actor, storeId: string, orderId: string) => {
  session.actor = actor;
  const req = new Request(`${ORIGIN}/x`, { method, headers: { "content-type": "application/json", "idempotency-key": randomUUID(), origin: ORIGIN }, ...(method === "POST" ? { body: "{}" } : {}) });
  const res = await route[method](req, { params: Promise.resolve({ storeId, orderId }) });
  return { status: res.status, body: await res.json() };
};

async function approvedOrder() {
  const { store, owner } = await makeStore();
  const access = await requireStoreAccess(owner, store.id, "order.approve");
  const product = await makeProduct(owner, store.id, { packSize: 1 });
  const supplier = await createSupplier(access, { name: "Nhà cung cấp A", phone: "0900000001" });
  const q = await quotes.createQuote(access, { supplierId: supplier.id as string, expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(), shippingFeeMinor: 0, lines: [{ productId: product.id, unitPriceMinor: 10_000, moqUnits: 1, leadDays: 2 }] });
  await quotes.confirmQuote(access, q.id, (await quotes.getQuote(access, q.id)).version);
  const draft = await orders.createOrder(access, { supplierId: supplier.id as string, quoteId: q.id, lines: [{ productId: product.id, qtyOrdered: 5 }] });
  const sent = await orders.submitOrder(access, draft.id, draft.version);
  await orders.approveOrder(access, sent.id, { revision: sent.revision, approvedHash: sent.contentHash });
  return { store, owner, orderId: draft.id as string };
}

describe("who may handle the supplier's link", () => {
  it("staff gets 403 for making and for revoking a link, and nothing changes", async () => {
    const s = await approvedOrder();
    const staff = await addMemberDirect(s.store.id, "STAFF");

    const made = await call("POST", staff, s.store.id, s.orderId);
    expect([made.status, made.body.error?.code]).toEqual([403, "FORBIDDEN"]);
    expect(JSON.stringify(made.body)).not.toContain("/supplier#");
    expect(await getDb().supplierLink.count({ where: { orderId: s.orderId } })).toBe(0);

    expect((await call("POST", s.owner, s.store.id, s.orderId)).status).toBe(201);
    const revoked = await call("DELETE", staff, s.store.id, s.orderId);
    expect([revoked.status, revoked.body.error?.code]).toEqual([403, "FORBIDDEN"]);
    expect(await getDb().supplierLink.count({ where: { orderId: s.orderId, revokedAt: null } })).toBe(1);
  });

  it("owner and manager still make and revoke links", async () => {
    const s = await approvedOrder();
    for (const actor of [s.owner, await addMemberDirect(s.store.id, "MANAGER")]) {
      const made = await call("POST", actor, s.store.id, s.orderId);
      expect(made.status).toBe(201);
      expect(made.body.data.url).toContain("/supplier#");
      const revoked = await call("DELETE", actor, s.store.id, s.orderId);
      expect([revoked.status, revoked.body.data?.revoked]).toEqual([200, 1]);
    }
  });

  it("the order screen offers the link to owner and manager only", async () => {
    const s = await approvedOrder();
    const offered = async (actor: Actor) => {
      const access = await requireStoreAccess(actor, s.store.id, "order.read");
      const o = await orders.getOrder(access, s.orderId);
      return [o.actions.createSupplierLink, o.canLinkForEscrow, mayDo(access, "SEND_LINK", false)];
    };
    expect(await offered(s.owner)).toEqual([true, false, true]);
    expect(await offered(await addMemberDirect(s.store.id, "MANAGER"))).toEqual([true, false, true]);
    expect(await offered(await addMemberDirect(s.store.id, "STAFF"))).toEqual([false, false, false]);
  });
});
