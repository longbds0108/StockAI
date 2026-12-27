import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { Actor } from "@/lib/server/auth/actor";

// the browser session as Auth.js returns it; the rule itself is the real one
const session = vi.hoisted(() => ({ value: null as unknown }));
vi.mock("@/lib/server/auth/auth", () => ({ auth: async () => session.value }));
const signIn = (a: Actor, at?: Date) => (session.value = { user: { id: a.userId, email: a.email }, signedInAt: at?.toISOString() });

const { getDb } = await import("@/lib/server/db");
const { requireStoreAccess } = await import("@/lib/server/permissions/access");
const orders = await import("@/lib/server/services/orders");
const quotes = await import("@/lib/server/services/quotes");
const { createSupplier } = await import("@/lib/server/services/suppliers");
const approve = await import("@/app/api/v1/stores/[storeId]/orders/[orderId]/approve/route");
const prepare = await import("@/app/api/v1/stores/[storeId]/treasury/prepare/route");
const { makeProduct, makeStore } = await import("./factories");

const ORIGIN = "http://localhost:3000";
const post = (path: string, body: unknown) => new Request(`${ORIGIN}${path}`, { method: "POST", headers: { "content-type": "application/json", "idempotency-key": randomUUID(), origin: ORIGIN }, body: JSON.stringify(body) });
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);

describe("decisions about money need a recent sign-in", () => {
  it("an old or unknown sign-in approves nothing; a recent one does", async () => {
    const { store, owner } = await makeStore("Recent sign-in (SYNTHETIC)");
    const access = await requireStoreAccess(owner, store.id, "order.approve");
    const p = await makeProduct(owner, store.id, { sku: "A", name: "A" });
    const s = await createSupplier(access, { name: "S" });
    const q = await quotes.createQuote(access, { supplierId: s.id, expiresAt: hoursAgo(-48).toISOString(), lines: [{ productId: p.id, unitPriceMinor: "500000", moqUnits: 1, leadDays: 1 }] });
    await quotes.confirmQuote(access, q.id, 1);
    let o = await orders.createOrder(access, { supplierId: s.id, quoteId: q.id, lines: [{ productId: p.id, qtyOrdered: 2 }] });
    o = await orders.submitOrder(access, o.id, o.version);
    const ask = () => approve.POST(post(`/api/v1/stores/${store.id}/orders/${o.id}/approve`, { revision: o.revision, approvedHash: o.contentHash }), { params: Promise.resolve({ storeId: store.id, orderId: o.id }) });
    const status = async () => (await getDb().purchaseOrder.findUniqueOrThrow({ where: { id: o.id } })).status;

    for (const signedInAt of [undefined, hoursAgo(13)]) {
      signIn(owner, signedInAt);
      const r = await ask();
      expect((await r.json()).error.code).toBe("REAUTH_REQUIRED");
      const t = await prepare.POST(post(`/api/v1/stores/${store.id}/treasury/prepare`, { kind: "FREEZE" }), { params: Promise.resolve({ storeId: store.id }) });
      expect((await t.json()).error.code).toBe("REAUTH_REQUIRED");
      expect(await status()).toBe("PENDING_APPROVAL");
    }
    signIn(owner, hoursAgo(1));
    expect((await ask()).status).toBe(200);
    expect(await status()).toBe("APPROVED");
  });
});
