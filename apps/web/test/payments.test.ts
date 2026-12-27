import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/lib/server/auth/actor";

const session = vi.hoisted(() => ({ actor: null as Actor | null }));
vi.mock("@/lib/server/auth/actor", () => ({ getActor: async () => session.actor }));

const { getDb } = await import("@/lib/server/db");
const { requireStoreAccess } = await import("@/lib/server/permissions/access");
const orders = await import("@/lib/server/services/orders");
const pay = await import("@/lib/server/services/payments");
const { createQuote, confirmQuote, getQuote } = await import("@/lib/server/services/quotes");
const { createSupplier } = await import("@/lib/server/services/suppliers");
const { receiveGoods } = await import("@/lib/server/services/receipts");
const { revenueSummary, resolvePeriod } = await import("@/lib/server/services/finance");
const { uploadEvidence, readEvidence } = await import("@/lib/server/services/disputes");
const { storeToday } = await import("@/lib/server/services/sales");
const { createSupplierLink, respondSupplierLink } = await import("@/lib/server/services/supplier-links");
const recordRoute = await import("@/app/api/v1/stores/[storeId]/orders/[orderId]/record-payment/route");
const { makeStore, makeProduct, addMemberDirect, expectCode } = await import("./factories");

/** Manual payment of a purchase order (spec 6.2, 7 record-payment), on the real database. */
const TODAY = storeToday("Asia/Ho_Chi_Minh");
const day = (n: number) => new Date(Date.parse(`${TODAY}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** 48 units at 12,000 ₫ and delivery 20,000 ₫ = 596,000 ₫, approved and confirmed by the supplier */
async function order(name = "Payments") {
  const { store, owner } = await makeStore(name);
  const access = await requireStoreAccess(owner, store.id, "order.approve");
  const product = await makeProduct(owner, store.id, { packSize: 1 });
  const supplier = await createSupplier(access, { name: "Supplier", phone: "0900000001" });
  const q = await createQuote(access, { supplierId: supplier.id, expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(), shippingFeeMinor: 20_000, lines: [{ productId: product.id, unitPriceMinor: 12_000, moqUnits: 1, leadDays: 2 }] });
  await confirmQuote(access, q.id, (await getQuote(access, q.id)).version);
  let o = await orders.createOrder(access, { supplierId: supplier.id, quoteId: q.id, lines: [{ productId: product.id, qtyOrdered: 48 }] });
  o = await orders.submitOrder(access, o.id, o.version);
  o = await orders.approveOrder(access, o.id, { revision: o.revision, approvedHash: o.contentHash });
  const link = await createSupplierLink(access, o.id, {});
  await respondSupplierLink(link.url.split("#").pop()!, { decision: "CONFIRMED" });
  const get = () => orders.getOrder(access, o.id);
  const version = async () => (await get()).version;
  const paid = async (minor: number, over: Record<string, unknown> = {}) => pay.recordPayment(access, o.id, await version(), { amountMinor: String(minor), paidOn: TODAY, method: "BANK_TRANSFER", reference: "FT-1", ...over });
  const receive = async (qty: number, ref = "DN-1") => receiveGoods(access, o.id, { deliveryRef: ref, lines: [{ orderLineId: (await get()).lines[0]!.id, qtyGood: qty }] });
  return { store, owner, access, product, id: o.id, get, version, paid, receive };
}
const close = (s: Awaited<ReturnType<typeof order>>) => orders.closeOrder(s.access, s.id, "All done");

describe("recording a payment", () => {
  it("keeps who, when, how, reference and note; the status says it was recorded by hand", async () => {
    const s = await order();
    expect((await s.get()).payment).toMatchObject({ status: "NOT_RECORDED", payableMinor: "596000", paidMinor: "0", outstandingMinor: "596000" });
    await s.paid(200_000, { note: "First part", paidOn: day(-1) });
    const o = await s.get();
    expect(o.payment).toMatchObject({ status: "MANUALLY_RECORDED", paidMinor: "200000", outstandingMinor: "396000" });
    expect(o.paymentEntries).toEqual([expect.objectContaining({ kind: "PAYMENT", amountMinor: "200000", paidOn: day(-1), method: "BANK_TRANSFER", reference: "FT-1", note: "First part", voided: false, recordedBy: s.owner.email })]);
    const audit = await getDb().auditEvent.findMany({ where: { storeId: s.store.id, action: "payment.record" } });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ resourceId: s.id, actorId: s.owner.userId });
  });

  it("refuses a zero, a future or very old day, another currency, an unknown method and an order not approved yet", async () => {
    const s = await order();
    await expectCode(s.paid(0), "VALIDATION_FAILED");
    await expectCode(s.paid(1000, { paidOn: day(1) }), "VALIDATION_FAILED");
    await expectCode(s.paid(1000, { paidOn: day(-400) }), "VALIDATION_FAILED");
    await expectCode(s.paid(1000, { paidOn: "2026-02-30" }), "VALIDATION_FAILED");
    await expectCode(s.paid(1000, { currency: "VND" }), "VALIDATION_FAILED");
    await expectCode(s.paid(1000, { method: "USDC_ONCHAIN" }), "VALIDATION_FAILED");
    const p2 = await makeProduct(s.owner, s.store.id, { packSize: 1 });
    const { supplierId } = await getDb().purchaseOrder.findUniqueOrThrow({ where: { id: s.id } });
    const q = await createQuote(s.access, { supplierId, expiresAt: new Date(Date.now() + 86_400_000 * 9).toISOString(), lines: [{ productId: p2.id, unitPriceMinor: 1000, moqUnits: 1, leadDays: 1 }] });
    await confirmQuote(s.access, q.id, (await getQuote(s.access, q.id)).version);
    const draft = await orders.createOrder(s.access, { supplierId, quoteId: q.id, lines: [{ productId: p2.id, qtyOrdered: 5 }] });
    await expectCode(pay.recordPayment(s.access, draft.id, draft.version, { amountMinor: "1000", paidOn: TODAY, method: "CASH" }), "INVALID_TRANSITION");
    expect(await getDb().orderPaymentEntry.count({ where: { storeId: s.store.id } })).toBe(0);
  });

  it("a mistake is taken back with a reason; the wrong row stays and cannot be taken back twice", async () => {
    const s = await order();
    const { entryId } = await s.paid(596_000);
    await expectCode(pay.voidPayment(s.access, s.id, await s.version(), { paymentId: entryId, note: "" }), "VALIDATION_FAILED");
    await pay.voidPayment(s.access, s.id, await s.version(), { paymentId: entryId, note: "Wrong order" });
    const o = await s.get();
    expect(o.payment).toMatchObject({ status: "NOT_RECORDED", paidMinor: "0" });
    expect(o.paymentEntries.map((e) => [e.kind, e.voided])).toEqual([["PAYMENT", true], ["VOID", false]]);
    await expectCode(pay.voidPayment(s.access, s.id, await s.version(), { paymentId: entryId, note: "Again" }), "ALREADY_CORRECTED");
  });

  it("history cannot be edited, deleted or emptied, even with database access", async () => {
    const s = await order();
    const { entryId } = await s.paid(1000);
    const db = getDb();
    await expect(db.orderPaymentEntry.update({ where: { id: entryId }, data: { amountMinor: 5n } })).rejects.toThrow();
    await expect(db.orderPaymentEntry.delete({ where: { id: entryId } })).rejects.toThrow();
    await expect(db.$executeRaw`TRUNCATE order_payment_entries CASCADE`).rejects.toThrow();
    expect((await db.orderPaymentEntry.findUniqueOrThrow({ where: { id: entryId } })).amountMinor).toBe(1000n);
  });

  it("paying changes neither stock nor revenue", async () => {
    const s = await order();
    const before = await getDb().inventoryMovement.count({ where: { storeId: s.store.id } });
    const period = resolvePeriod({ period: "today" }, "Asia/Ho_Chi_Minh");
    const revenue = await revenueSummary(s.access, period);
    await s.paid(596_000);
    expect(await getDb().inventoryMovement.count({ where: { storeId: s.store.id } })).toBe(before);
    expect(await revenueSummary(s.access, period)).toEqual(revenue);
  });
});

describe("closing needs the goods and the money", () => {
  it("goods received but nothing paid: refused; nothing changes; paid in full: closed", async () => {
    const s = await order();
    await s.receive(48);
    const before = await s.get();
    await expect(close(s)).rejects.toMatchObject({ code: "ORDER_NOT_SETTLED", details: { reason: "PAYMENT_MISSING" } });
    expect(await s.get()).toEqual(before);
    await s.paid(500_000);
    await expectCode(close(s), "ORDER_NOT_SETTLED");
    await s.paid(96_000, { method: "CASH" });
    expect((await close(s)).status).toBe("CLOSED");
  });

  it("paid but no goods received: still refused", async () => {
    const s = await order();
    await s.paid(596_000);
    await expectCode(close(s), "INVALID_TRANSITION");
  });

  it("valid credit terms allow closing; the debt stays visible, and an expired term does not count", async () => {
    const s = await order();
    await s.receive(48);
    await expectCode(pay.recordCreditTerms(s.access, s.id, await s.version(), { dueOn: day(-1), note: "Agreed" }), "VALIDATION_FAILED");
    await expectCode(pay.recordCreditTerms(s.access, s.id, await s.version(), { dueOn: day(15) }), "VALIDATION_FAILED");
    await pay.recordCreditTerms(s.access, s.id, await s.version(), { dueOn: day(0), note: "Agreed by phone" });
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 2 * 86_400_000 });
    try {
      await expect(close(s)).rejects.toMatchObject({ code: "ORDER_NOT_SETTLED", details: { reason: "CREDIT_TERMS_EXPIRED" } });
    } finally {
      vi.useRealTimers();
    }
    await pay.recordCreditTerms(s.access, s.id, await s.version(), { dueOn: day(15), note: "Moved to later" });
    const closed = await close(s);
    expect(closed).toMatchObject({ status: "CLOSED", payment: { status: "NOT_RECORDED", outstandingMinor: "596000", dueOn: day(15), overdue: false } });
    await s.paid(596_000); // paid after closing
    expect((await s.get()).payment).toMatchObject({ status: "MANUALLY_RECORDED", outstandingMinor: "0" });
  });

  it("short delivery: only the goods that arrived are owed; paid too much needs review until a person accepts it", async () => {
    const s = await order();
    await s.paid(596_000);
    await s.receive(40);
    await orders.flagOrderForReview(s.access, s.id, "8 missing", await s.version());
    expect((await s.get()).payment).toMatchObject({ status: "NEEDS_REVIEW", payableMinor: "500000", paidMinor: "596000" });
    await expect(close(s)).rejects.toMatchObject({ code: "ORDER_NOT_SETTLED", details: { reason: "PAYMENT_NEEDS_REVIEW" } });
    const seen = { paidMinor: "596000", payableMinor: "500000" };
    await expectCode(pay.reconcilePayment(s.access, s.id, await s.version(), seen), "VALIDATION_FAILED"); // a difference needs a reason
    await expectCode(pay.reconcilePayment(s.access, s.id, await s.version(), { ...seen, payableMinor: "596000", note: "old page" }), "VERSION_CONFLICT");
    await pay.reconcilePayment(s.access, s.id, await s.version(), { ...seen, note: "Supplier keeps it for the next order" });
    expect((await s.get()).payment).toMatchObject({ status: "RECONCILED_MANUAL" });
    expect((await close(s)).status).toBe("CLOSED");
  });
});

describe("who may do what", () => {
  it("only the owner records; a manager and staff are refused; staff do not see amounts", async () => {
    const s = await order();
    await s.paid(100_000);
    for (const role of ["MANAGER", "STAFF", "VIEWER"] as const) {
      const a = await requireStoreAccess(await addMemberDirect(s.store.id, role), s.store.id, "order.read");
      await expectCode(pay.recordPayment(a, s.id, await s.version(), { amountMinor: "1", paidOn: TODAY, method: "CASH" }), "FORBIDDEN");
      const seen = await orders.getOrder(a, s.id);
      expect(seen.payment!.status).toBe("MANUALLY_RECORDED");
      if (role !== "MANAGER") expect(seen).toMatchObject({ payment: { paidMinor: null, outstandingMinor: null }, paymentEntries: [] });
    }
  });

  it("another store sees nothing and can use neither the order nor its files", async () => {
    const s = await order();
    const other = await order("Other store");
    await expectCode(pay.recordPayment(other.access, s.id, 1, { amountMinor: "1", paidOn: TODAY, method: "CASH" }), "NOT_FOUND");
    const png = new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
    const { id: docId } = await uploadEvidence(other.access, { bytes: png, fileName: "slip.png" });
    await expectCode(s.paid(1000, { documentId: docId }), "NOT_FOUND");
    await other.paid(1000, { documentId: docId });
    expect((await readEvidence(other.access, docId)).bytes.length).toBeGreaterThan(0);
    const staff = await requireStoreAccess(await addMemberDirect(other.store.id, "STAFF"), other.store.id, "order.read");
    await expectCode(readEvidence(staff, docId), "NOT_FOUND");
  });

  it("an Arc Testnet demo store takes no payment typed by hand", async () => {
    const s = await order();
    await getDb().store.update({ where: { id: s.store.id }, data: { mode: "ARC_TESTNET" } });
    await expectCode(s.paid(1000), "FEATURE_DISABLED");
    expect((await s.get()).payment).toBeNull();
  });
});

describe("the same click twice, and two people at once", () => {
  const call = (s: Awaited<ReturnType<typeof order>>, version: number, key: string, body: object) =>
    recordRoute.POST(
      new Request(`http://localhost:3000/api/v1/stores/${s.store.id}/orders/${s.id}/record-payment`, {
        method: "POST",
        headers: { origin: "http://localhost:3000", "content-type": "application/json", "idempotency-key": key, "if-match": `"${version}"` },
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ storeId: s.store.id, orderId: s.id }) },
    );
  const body = { amountMinor: "596000", paidOn: TODAY, method: "CASH" };
  beforeEach(() => (session.actor = null));

  it("a repeated request answers the same and records once; a new click on an old page is refused", async () => {
    const s = await order();
    session.actor = s.owner;
    const v = await s.version();
    const key = randomUUID();
    const a = await call(s, v, key, body);
    const b = await call(s, v, key, body);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(((await b.json()) as { data: { entryId: string } }).data.entryId).toBe(((await a.json()) as { data: { entryId: string } }).data.entryId);
    expect((await call(s, v, randomUUID(), body)).status).toBe(409);
    expect(await getDb().orderPaymentEntry.count({ where: { orderId: s.id } })).toBe(1);
  });

  it("ten at once: exactly one payment", async () => {
    const s = await order();
    const v = await s.version();
    const r = await Promise.allSettled(Array.from({ length: 10 }, () => pay.recordPayment(s.access, s.id, v, body)));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect((await s.get()).payment).toMatchObject({ paidMinor: "596000", outstandingMinor: "0" });
  });
});
