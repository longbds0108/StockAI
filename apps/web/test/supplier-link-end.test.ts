import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import * as orders from "@/lib/server/services/orders";
import { confirmQuote, createQuote, getQuote } from "@/lib/server/services/quotes";
import { declareShipment, refreshSupplierEscrow } from "@/lib/server/services/supplier-escrow";
import { createSupplierLink, respondSupplierLink, revokeSupplierLinks, viewSupplierLink } from "@/lib/server/services/supplier-links";
import { createSupplier } from "@/lib/server/services/suppliers";
import { expectCode, makeProduct, makeStore } from "./factories";

/**
 * An answered link stays open so that the supplier can follow the order. It must still have an end, the store must be
 * able to take it back, and it must never show what the store changed afterwards.
 */
const DAY = 86_400_000;

async function answered(decision: "CONFIRMED" | "CHANGE_REQUESTED") {
  const { store, owner } = await makeStore();
  const access = await requireStoreAccess(owner, store.id, "order.approve");
  const product = await makeProduct(owner, store.id, { packSize: 1 });
  const supplierId = (await createSupplier(access, { name: "Supplier A", phone: "0900000001" })).id as string;
  const q = await createQuote(access, { supplierId, expiresAt: new Date(Date.now() + 30 * DAY).toISOString(), shippingFeeMinor: 0, lines: [{ productId: product.id, unitPriceMinor: 10_000, moqUnits: 1, leadDays: 2 }] });
  await confirmQuote(access, q.id, (await getQuote(access, q.id)).version);
  let o = await orders.createOrder(access, { supplierId, quoteId: q.id, lines: [{ productId: product.id, qtyOrdered: 5 }] });
  o = await orders.submitOrder(access, o.id, o.version);
  o = await orders.approveOrder(access, o.id, { revision: o.revision, approvedHash: o.contentHash });
  const token = (await createSupplierLink(access, o.id, { hours: 1 })).url.split("#")[1]!;
  await respondSupplierLink(token, { decision, note: "see you" });
  return { access, productId: product.id, orderId: o.id, token, order: () => orders.getOrder(access, o.id) };
}
/** every way the public side can be used with this token */
async function refusedEverywhere(token: string, code: string) {
  await expectCode(viewSupplierLink(token), code);
  await expectCode(refreshSupplierEscrow(token), code);
  await expectCode(declareShipment(token, { trackingNumber: `VN-${randomUUID()}` }), code);
}
/** only the clock of this process moves; the database keeps its own */
const at = (ms: number) => vi.useFakeTimers({ toFake: ["Date"], now: ms });
afterEach(() => void vi.useRealTimers());

describe("the end of an answered supplier link", () => {
  it("the store takes it back: from then on it opens nothing", async () => {
    const s = await answered("CONFIRMED");
    expect((await viewSupplierLink(s.token)).state).toBe("ANSWERED");
    expect((await s.order()).links[0]).toMatchObject({ active: false, revocable: true });
    expect(await revokeSupplierLinks(s.access, s.orderId)).toEqual({ revoked: 1 });
    await refusedEverywhere(s.token, "LINK_REVOKED");
    await expectCode(respondSupplierLink(s.token, { decision: "REJECTED" }), "LINK_REVOKED");
    expect((await s.order()).links[0]).toMatchObject({ active: false, revocable: false });
    // the answer itself stays
    expect((await s.order()).status).toBe("SUPPLIER_CONFIRMED");
  });

  it("a new link replaces an answered one as well", async () => {
    const s = await answered("CHANGE_REQUESTED");
    const fresh = (await createSupplierLink(s.access, s.orderId, {})).url.split("#")[1]!;
    await refusedEverywhere(s.token, "LINK_REVOKED");
    expect((await viewSupplierLink(fresh)).state).toBe("OPEN");
  });

  it("it outlives its first hour, and ends 30 days after the delivery deadline", async () => {
    const s = await answered("CONFIRMED");
    const deadline = Date.parse((await s.order()).deliveryDeadline);
    at(deadline + 29 * DAY);
    expect((await viewSupplierLink(s.token)).state).toBe("ANSWERED");
    at(deadline + 31 * DAY);
    await refusedEverywhere(s.token, "LINK_EXPIRED");
  });

  it("the store changes the order: the old link shows nothing of it", async () => {
    const s = await answered("CHANGE_REQUESTED");
    const draft = await orders.reviseOrder(s.access, s.orderId, "another quantity", (await s.order()).version);
    await orders.updateDraft(s.access, s.orderId, draft.version, { lines: [{ productId: s.productId, qtyOrdered: 77 }] });
    await refusedEverywhere(s.token, "LINK_STALE");
    // a repeat of the answer gets that answer back, and nothing of the order
    expect(await respondSupplierLink(s.token, { decision: "CONFIRMED" })).toEqual({ state: "ANSWERED", decision: "CHANGE_REQUESTED", at: expect.any(String), replayed: true });
    // after its own time it is simply over
    at(Date.now() + 2 * DAY);
    await refusedEverywhere(s.token, "LINK_EXPIRED");
  });
});
