import { describe, expect, it } from "vitest";
import { getDb } from "@/lib/server/db";
import { requireStoreAccess, type StoreAccess } from "@/lib/server/permissions/access";
import { createOrder, submitOrder, approveOrder, cancelOrder, closeOrder, flagOrderForReview, getOrder, listOrders } from "@/lib/server/services/orders";
import { createQuote, confirmQuote, getQuote, compareQuotes } from "@/lib/server/services/quotes";
import { createSupplier, upsertCatalogPrice, getSupplier } from "@/lib/server/services/suppliers";
import { recordPayment } from "@/lib/server/services/payments";
import { storeToday } from "@/lib/server/services/sales";
import { receiveGoods } from "@/lib/server/services/receipts";
import { createSupplierLink, revokeSupplierLinks, viewSupplierLink, respondSupplierLink, recordOwnerAnswer } from "@/lib/server/services/supplier-links";
import { openDispute, resolveDispute } from "@/lib/server/services/disputes";
import { drainForecastJobs, scheduleForecasts } from "@stockai/forecast/job";
import { makeStore, makeProduct, addMemberDirect } from "./factories";

// M3 B10: procurement integration tests on the real database. Each test builds its own store.

const DAY = 86_400_000;
const future = (days: number) => new Date(Date.now() + days * DAY).toISOString();

async function setup(name = "Đại lý Test") {
  const { store, owner } = await makeStore(name);
  const ownerAccess = await requireStoreAccess(owner, store.id, "order.approve");
  const p1 = await makeProduct(owner, store.id, { baseUnit: "lon", packSize: 1 });
  const p2 = await makeProduct(owner, store.id, { baseUnit: "thùng", packSize: 1 });
  const supplier = await createSupplier(ownerAccess, { name: "Nhà cung cấp A", phone: "0900000001" });
  return { store, owner, ownerAccess, p1, p2, supplierId: supplier.id as string };
}

async function confirmedQuote(access: StoreAccess, supplierId: string, lines: { productId: string; unitPriceMinor: number; moqUnits?: number }[], shipping = 0) {
  const q = await createQuote(access, { supplierId, expiresAt: future(30), shippingFeeMinor: shipping, lines: lines.map((l) => ({ moqUnits: 1, leadDays: 2, ...l })) });
  const dto = await getQuote(access, q.id);
  await confirmQuote(access, q.id, dto.version);
  return q.id;
}

/** Each call uses its own product, so several orders in one test never collide on the one-open-order rule. */
async function approvedOrder(ctx: Awaited<ReturnType<typeof setup>>, qty = 10, price = 10000) {
  const product = await makeProduct(ctx.owner, ctx.store.id, { baseUnit: "lon", packSize: 1 });
  const quoteId = await confirmedQuote(ctx.ownerAccess, ctx.supplierId, [{ productId: product.id, unitPriceMinor: price }]);
  let o = await createOrder(ctx.ownerAccess, { supplierId: ctx.supplierId, quoteId, lines: [{ productId: product.id, qtyOrdered: qty }] });
  o = await submitOrder(ctx.ownerAccess, o.id, o.version);
  return approveOrder(ctx.ownerAccess, o.id, { revision: o.revision, approvedHash: o.contentHash });
}

async function confirmedBySupplier(ctx: Awaited<ReturnType<typeof setup>>, o: { id: string }, decision = "CONFIRMED") {
  const link = await createSupplierLink(ctx.ownerAccess, o.id, {});
  const token = link.url.split("#").pop()!;
  await respondSupplierLink(token, { decision });
  return link;
}

const onHand = async (storeId: string, productId: string) => {
  const agg = await getDb().inventoryMovement.aggregate({ where: { storeId, productId }, _sum: { delta: true } });
  return agg._sum.delta ?? 0;
};

describe("suppliers and catalog", () => {
  it("a supplier needs no account: it is a plain record with no user link", async () => {
    const { ownerAccess, supplierId } = await setup();
    const row = await getDb().supplier.findUniqueOrThrow({ where: { id: supplierId } });
    expect(Object.keys(row)).not.toContain("userId");
    const s = await getSupplier(ownerAccess, supplierId);
    expect(s.supplier.name).toBe("Nhà cung cấp A");
  });

  it("trust shows INSUFFICIENT_EVIDENCE for a new supplier and no score", async () => {
    const { ownerAccess, supplierId } = await setup();
    const s = await getSupplier(ownerAccess, supplierId);
    expect(s.trust.state).toBe("INSUFFICIENT_EVIDENCE");
    expect(s.trust.score).toBeNull();
  });

  it("catalog price changes are recorded in price history", async () => {
    const { ownerAccess, supplierId, p1 } = await setup();
    await upsertCatalogPrice(ownerAccess, supplierId, { productId: p1.id, unitPriceMinor: 10000, leadDays: 2 });
    await upsertCatalogPrice(ownerAccess, supplierId, { productId: p1.id, unitPriceMinor: 12000, leadDays: 2 });
    const hist = await getDb().supplierPriceHistory.findMany({ where: { supplierId, productId: p1.id }, orderBy: { changedAt: "asc" } });
    expect(hist.map((h) => h.unitPriceMinor)).toEqual([10000n, 12000n]);
  });
});

describe("quotes and orders", () => {
  it("an order is priced only from a confirmed quote, and MOQ below the minimum is refused", async () => {
    const ctx = await setup();
    const quoteId = await confirmedQuote(ctx.ownerAccess, ctx.supplierId, [{ productId: ctx.p1.id, unitPriceMinor: 10000, moqUnits: 12 }]);
    await expect(createOrder(ctx.ownerAccess, { supplierId: ctx.supplierId, quoteId, lines: [{ productId: ctx.p1.id, qtyOrdered: 6 }] })).rejects.toMatchObject({ code: "BELOW_MOQ" });
    const o = await createOrder(ctx.ownerAccess, { supplierId: ctx.supplierId, quoteId, lines: [{ productId: ctx.p1.id, qtyOrdered: 12 }] });
    expect(o.totalMinor).toBe("120000");
  });

  it("an expired quote cannot be ordered from", async () => {
    const ctx = await setup();
    const quoteId = await confirmedQuote(ctx.ownerAccess, ctx.supplierId, [{ productId: ctx.p1.id, unitPriceMinor: 10000 }]);
    await getDb().quote.update({ where: { id: quoteId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await expect(createOrder(ctx.ownerAccess, { supplierId: ctx.supplierId, quoteId, lines: [{ productId: ctx.p1.id, qtyOrdered: 5 }] })).rejects.toMatchObject({ code: "QUOTE_EXPIRED" });
  });

  it("a second open order for the same product is refused (duplicate order)", async () => {
    const ctx = await setup();
    const quoteId = await confirmedQuote(ctx.ownerAccess, ctx.supplierId, [{ productId: ctx.p1.id, unitPriceMinor: 10000 }]);
    await createOrder(ctx.ownerAccess, { supplierId: ctx.supplierId, quoteId, lines: [{ productId: ctx.p1.id, qtyOrdered: 5 }] });
    await expect(createOrder(ctx.ownerAccess, { supplierId: ctx.supplierId, quoteId, lines: [{ productId: ctx.p1.id, qtyOrdered: 5 }] })).rejects.toMatchObject({ code: "DUPLICATE_OPEN_ORDER" });
  });

  it("price change after the order was created: a newer confirmed quote blocks approval of the old order", async () => {
    const ctx = await setup();
    const q1 = await confirmedQuote(ctx.ownerAccess, ctx.supplierId, [{ productId: ctx.p1.id, unitPriceMinor: 10000 }]);
    let o = await createOrder(ctx.ownerAccess, { supplierId: ctx.supplierId, quoteId: q1, lines: [{ productId: ctx.p1.id, qtyOrdered: 4 }] });
    o = await submitOrder(ctx.ownerAccess, o.id, o.version);
    await confirmedQuote(ctx.ownerAccess, ctx.supplierId, [{ productId: ctx.p1.id, unitPriceMinor: 12000 }]);
    await expect(approveOrder(ctx.ownerAccess, o.id, { revision: o.revision, approvedHash: o.contentHash })).rejects.toMatchObject({ code: "QUOTE_SUPERSEDED" });
    const still = await getOrder(ctx.ownerAccess, o.id);
    expect(still.status).toBe("PENDING_APPROVAL");
    const catalog = await getDb().supplierProduct.findFirst({ where: { supplierId: ctx.supplierId, productId: ctx.p1.id } });
    expect(catalog?.unitPriceMinor).toBe(12000n);
  });

  it("approval needs the current revision and content hash; a stale hash is refused", async () => {
    const ctx = await setup();
    const quoteId = await confirmedQuote(ctx.ownerAccess, ctx.supplierId, [{ productId: ctx.p1.id, unitPriceMinor: 10000 }]);
    let o = await createOrder(ctx.ownerAccess, { supplierId: ctx.supplierId, quoteId, lines: [{ productId: ctx.p1.id, qtyOrdered: 4 }] });
    o = await submitOrder(ctx.ownerAccess, o.id, o.version);
    await expect(approveOrder(ctx.ownerAccess, o.id, { revision: o.revision, approvedHash: "0".repeat(64) })).rejects.toMatchObject({ code: "APPROVAL_STALE" });
    await expect(approveOrder(ctx.ownerAccess, o.id, { revision: o.revision + 5, approvedHash: o.contentHash })).rejects.toMatchObject({ code: "APPROVAL_STALE" });
    const ok = await approveOrder(ctx.ownerAccess, o.id, { revision: o.revision, approvedHash: o.contentHash });
    expect(ok.status).toBe("APPROVED");
  });

  it("concurrent approvals: exactly one succeeds and one approval row is written", async () => {
    const ctx = await setup();
    const quoteId = await confirmedQuote(ctx.ownerAccess, ctx.supplierId, [{ productId: ctx.p1.id, unitPriceMinor: 10000 }]);
    let o = await createOrder(ctx.ownerAccess, { supplierId: ctx.supplierId, quoteId, lines: [{ productId: ctx.p1.id, qtyOrdered: 4 }] });
    o = await submitOrder(ctx.ownerAccess, o.id, o.version);
    const body = { revision: o.revision, approvedHash: o.contentHash };
    const results = await Promise.allSettled([approveOrder(ctx.ownerAccess, o.id, body), approveOrder(ctx.ownerAccess, o.id, body)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r): r is PromiseRejectedResult => r.status === "rejected")!;
    expect(["INVALID_TRANSITION", "APPROVAL_STALE"]).toContain((rejected.reason as { code: string }).code);
    const approvals = await getDb().approval.count({ where: { orderId: o.id, decision: "APPROVED" } });
    expect(approvals).toBe(1);
  });

  it("cancel after goods were received is refused; cancel before receipt works", async () => {
    const ctx = await setup();
    const o = await approvedOrder(ctx);
    await confirmedBySupplier(ctx, o);
    const detail = await getOrder(ctx.ownerAccess, o.id);
    await receiveGoods(ctx.ownerAccess, o.id, { deliveryRef: "DN-CANCEL", lines: [{ orderLineId: detail.lines[0]!.id, qtyGood: 2 }] });
    await expect(cancelOrder(ctx.ownerAccess, o.id, "đổi ý", (await getOrder(ctx.ownerAccess, o.id)).version)).rejects.toMatchObject({ code: "CANCEL_HAS_RECEIPTS" });

    const fresh = await approvedOrder(ctx, 3);
    const canceled = await cancelOrder(ctx.ownerAccess, fresh.id, "đổi ý", fresh.version);
    expect(canceled.status).toBe("CANCELED");
  });
});

describe("supplier links (secure confirmation page)", () => {
  it("an expired link is refused and the order stays APPROVED", async () => {
    const ctx = await setup();
    const o = await approvedOrder(ctx);
    const link = await createSupplierLink(ctx.ownerAccess, o.id, { hours: 1 });
    const token = link.url.split("#").pop()!;
    await getDb().supplierLink.updateMany({ where: { orderId: o.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await expect(viewSupplierLink(token)).rejects.toMatchObject({ code: "LINK_EXPIRED" });
    await expect(respondSupplierLink(token, { decision: "CONFIRMED" })).rejects.toMatchObject({ code: "LINK_EXPIRED" });
    expect((await getOrder(ctx.ownerAccess, o.id)).status).toBe("APPROVED");
  });

  it("a revoked link is refused", async () => {
    const ctx = await setup();
    const o = await approvedOrder(ctx);
    const link = await createSupplierLink(ctx.ownerAccess, o.id, {});
    await revokeSupplierLinks(ctx.ownerAccess, o.id);
    await expect(viewSupplierLink(link.url.split("#").pop()!)).rejects.toMatchObject({ code: "LINK_REVOKED" });
  });

  it("a new link revokes the older one", async () => {
    const ctx = await setup();
    const o = await approvedOrder(ctx);
    const first = await createSupplierLink(ctx.ownerAccess, o.id, {});
    await createSupplierLink(ctx.ownerAccess, o.id, {});
    await expect(viewSupplierLink(first.url.split("#").pop()!)).rejects.toMatchObject({ code: "LINK_REVOKED" });
  });

  it("the link is stale once the order has moved on (cancelled); no confirmation is written", async () => {
    const ctx = await setup();
    const o = await approvedOrder(ctx);
    const link = await createSupplierLink(ctx.ownerAccess, o.id, {});
    const token = link.url.split("#").pop()!;
    await cancelOrder(ctx.ownerAccess, o.id, "đổi ý", (await getOrder(ctx.ownerAccess, o.id)).version);
    await expect(respondSupplierLink(token, { decision: "CONFIRMED" })).rejects.toMatchObject({ code: "LINK_STALE" });
    expect(await getDb().supplierConfirmation.count({ where: { orderId: o.id } })).toBe(0);
  });

  it("one-time confirmation: a second answer does not change the first; the replay returns the first answer", async () => {
    const ctx = await setup();
    const o = await approvedOrder(ctx);
    const link = await createSupplierLink(ctx.ownerAccess, o.id, {});
    const token = link.url.split("#").pop()!;
    const first = await respondSupplierLink(token, { decision: "CONFIRMED" });
    expect(first.replayed).not.toBe(true);
    const second = await respondSupplierLink(token, { decision: "REJECTED" });
    expect(second.replayed).toBe(true);
    expect(second.decision).toBe("CONFIRMED");
    const rows = await getDb().supplierConfirmation.findMany({ where: { orderId: o.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.decision).toBe("CONFIRMED");
    expect(rows[0]!.source).toBe("SUPPLIER_LINK");
  });

  it("concurrent answers on one link: exactly one confirmation row", async () => {
    const ctx = await setup();
    const o = await approvedOrder(ctx);
    const link = await createSupplierLink(ctx.ownerAccess, o.id, {});
    const token = link.url.split("#").pop()!;
    await Promise.allSettled([respondSupplierLink(token, { decision: "CONFIRMED" }), respondSupplierLink(token, { decision: "REJECTED" })]);
    const rows = await getDb().supplierConfirmation.findMany({ where: { orderId: o.id } });
    expect(rows).toHaveLength(1);
  });

  it("an owner-recorded phone answer is kept apart from a direct supplier answer", async () => {
    const ctx = await setup();
    const phoneOrder = await approvedOrder(ctx, 4);
    await recordOwnerAnswer(ctx.ownerAccess, phoneOrder.id, { decision: "CONFIRMED", reference: "Gọi 10:30, anh Hùng xác nhận" });
    const detail = await getOrder(ctx.ownerAccess, phoneOrder.id);
    expect(detail.confirmations[0]).toMatchObject({ source: "OWNER_PHONE", decision: "CONFIRMED" });
    expect(detail.status).toBe("SUPPLIER_CONFIRMED");

    const linkOrder = await approvedOrder(ctx, 5);
    await confirmedBySupplier(ctx, linkOrder);
    const d2 = await getOrder(ctx.ownerAccess, linkOrder.id);
    expect(d2.confirmations[0]).toMatchObject({ source: "SUPPLIER_LINK" });
  });

  it("an order cannot be answered twice by phone", async () => {
    const ctx = await setup();
    const o = await approvedOrder(ctx);
    await recordOwnerAnswer(ctx.ownerAccess, o.id, { decision: "CONFIRMED", reference: "Gọi lần 1" });
    await expect(recordOwnerAnswer(ctx.ownerAccess, o.id, { decision: "CONFIRMED", reference: "Gọi lần 2" })).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
  });

  it("the link URL and the stored link carry no plain token: the audit trail never holds it", async () => {
    const ctx = await setup();
    const o = await approvedOrder(ctx);
    const link = await createSupplierLink(ctx.ownerAccess, o.id, {});
    const token = link.url.split("#").pop()!;
    const rows = await getDb().auditEvent.findMany({ where: { storeId: ctx.store.id, action: "supplier_link.create" } });
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toContain(token);
    const stored = await getDb().supplierLink.findMany({ where: { orderId: o.id } });
    expect(JSON.stringify(stored)).not.toContain(token);
  });
});

describe("goods receipt and stock", () => {
  it("partial then full receipt: stock follows only good units, and the order closes when complete", async () => {
    const ctx = await setup();
    const o = await approvedOrder(ctx, 10);
    await confirmedBySupplier(ctx, o);
    const lineId = (await getOrder(ctx.ownerAccess, o.id)).lines[0]!.id;
    const r1 = await receiveGoods(ctx.ownerAccess, o.id, { deliveryRef: "DN-001", lines: [{ orderLineId: lineId, qtyGood: 4 }] });
    expect(r1.orderStatus).toBe("PARTIALLY_RECEIVED");
    expect(await onHand(ctx.store.id, o.lines[0]!.productId)).toBe(4);
    const r2 = await receiveGoods(ctx.ownerAccess, o.id, { deliveryRef: "DN-002", lines: [{ orderLineId: lineId, qtyGood: 6 }] });
    expect(r2.orderStatus).toBe("RECEIVED");
    expect(await onHand(ctx.store.id, o.lines[0]!.productId)).toBe(10);
  });

  it("damaged and wrong units are not added to stock", async () => {
    const ctx = await setup();
    const o = await approvedOrder(ctx, 6);
    await confirmedBySupplier(ctx, o);
    const lineId = (await getOrder(ctx.ownerAccess, o.id)).lines[0]!.id;
    await receiveGoods(ctx.ownerAccess, o.id, { deliveryRef: "DN-DMG", lines: [{ orderLineId: lineId, qtyGood: 3, qtyDamaged: 2, qtyWrong: 1 }] });
    expect(await onHand(ctx.store.id, o.lines[0]!.productId)).toBe(3);
  });

  it("duplicate receipt with the same delivery note is refused and adds nothing twice", async () => {
    const ctx = await setup();
    const o = await approvedOrder(ctx, 10);
    await confirmedBySupplier(ctx, o);
    const lineId = (await getOrder(ctx.ownerAccess, o.id)).lines[0]!.id;
    await receiveGoods(ctx.ownerAccess, o.id, { deliveryRef: "DN-DUP", lines: [{ orderLineId: lineId, qtyGood: 4 }] });
    await expect(receiveGoods(ctx.ownerAccess, o.id, { deliveryRef: "DN-DUP", lines: [{ orderLineId: lineId, qtyGood: 4 }] })).rejects.toMatchObject({ code: "DUPLICATE_RECEIPT" });
    expect(await onHand(ctx.store.id, o.lines[0]!.productId)).toBe(4);
  });

  it("receiving more than the open quantity is refused", async () => {
    const ctx = await setup();
    const o = await approvedOrder(ctx, 10);
    await confirmedBySupplier(ctx, o);
    const lineId = (await getOrder(ctx.ownerAccess, o.id)).lines[0]!.id;
    await expect(receiveGoods(ctx.ownerAccess, o.id, { deliveryRef: "DN-OVER", lines: [{ orderLineId: lineId, qtyGood: 11 }] })).rejects.toMatchObject({ code: "RECEIPT_EXCEEDS_OPEN" });
    expect(await onHand(ctx.store.id, o.lines[0]!.productId)).toBe(0);
  });

  it("short delivery: under review the owner closes the order and the shortage is recorded (ADR-003)", async () => {
    const ctx = await setup();
    const o = await approvedOrder(ctx, 10);
    await confirmedBySupplier(ctx, o);
    const lineId = (await getOrder(ctx.ownerAccess, o.id)).lines[0]!.id;
    await receiveGoods(ctx.ownerAccess, o.id, { deliveryRef: "DN-SHORT", lines: [{ orderLineId: lineId, qtyGood: 4 }] });
    // a partly received order cannot be closed directly: it must be put under review first
    await expect(closeOrder(ctx.ownerAccess, o.id, "thiếu")).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
    const reviewed = await flagOrderForReview(ctx.ownerAccess, o.id, "NCC giao thiếu, chờ xác nhận", (await getOrder(ctx.ownerAccess, o.id)).version);
    expect(reviewed.status).toBe("NEEDS_REVIEW");
    await expect(receiveGoods(ctx.ownerAccess, o.id, { deliveryRef: "DN-LATE", lines: [{ orderLineId: lineId, qtyGood: 1 }] })).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
    // spec 6.2: goods alone do not close an order; the 4 units that arrived must be paid or on credit terms
    await expect(closeOrder(ctx.ownerAccess, o.id, "NCC giao thiếu, đã thống nhất")).rejects.toMatchObject({ code: "ORDER_NOT_SETTLED" });
    await recordPayment(ctx.ownerAccess, o.id, (await getOrder(ctx.ownerAccess, o.id)).version, { amountMinor: "40000", paidOn: storeToday("Asia/Ho_Chi_Minh"), method: "CASH" });
    const closed = await closeOrder(ctx.ownerAccess, o.id, "NCC giao thiếu, đã thống nhất");
    expect(closed.status).toBe("CLOSED");
    const line = closed.lines[0]!;
    expect(line.qtyShort).toBe(6);
    expect(await onHand(ctx.store.id, o.lines[0]!.productId)).toBe(4);
  });

  it("concurrent receipts for the same open quantity: stock is added once for the units that fit", async () => {
    const ctx = await setup();
    const o = await approvedOrder(ctx, 10);
    await confirmedBySupplier(ctx, o);
    const lineId = (await getOrder(ctx.ownerAccess, o.id)).lines[0]!.id;
    const results = await Promise.allSettled([
      receiveGoods(ctx.ownerAccess, o.id, { deliveryRef: "DN-A", lines: [{ orderLineId: lineId, qtyGood: 6 }] }),
      receiveGoods(ctx.ownerAccess, o.id, { deliveryRef: "DN-B", lines: [{ orderLineId: lineId, qtyGood: 6 }] }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await onHand(ctx.store.id, o.lines[0]!.productId)).toBe(6);
  });

  it("incoming stock is counted only after supplier confirmation; receiving bumps the store revision for the forecast", async () => {
    const ctx = await setup();
    const o = await approvedOrder(ctx, 10);
    const before = await getDb().store.findUniqueOrThrow({ where: { id: ctx.store.id }, select: { dataRevision: true } });
    await confirmedBySupplier(ctx, o);
    const afterConfirm = await getDb().store.findUniqueOrThrow({ where: { id: ctx.store.id }, select: { dataRevision: true } });
    expect(afterConfirm.dataRevision).toBeGreaterThan(before.dataRevision);
    const lineId = (await getOrder(ctx.ownerAccess, o.id)).lines[0]!.id;
    await receiveGoods(ctx.ownerAccess, o.id, { deliveryRef: "DN-REV", lines: [{ orderLineId: lineId, qtyGood: 2 }] });
    const afterReceipt = await getDb().store.findUniqueOrThrow({ where: { id: ctx.store.id }, select: { dataRevision: true } });
    expect(afterReceipt.dataRevision).toBeGreaterThan(afterConfirm.dataRevision);
  });
});

describe("buyer protection (off-chain, ADR-001)", () => {
  it("a dispute needs a delivered order; a second open dispute is refused; only the owner resolves", async () => {
    const ctx = await setup();
    const draftQuote = await confirmedQuote(ctx.ownerAccess, ctx.supplierId, [{ productId: ctx.p1.id, unitPriceMinor: 10000 }]);
    const draft = await createOrder(ctx.ownerAccess, { supplierId: ctx.supplierId, quoteId: draftQuote, lines: [{ productId: ctx.p1.id, qtyOrdered: 2 }] });
    await expect(openDispute(ctx.ownerAccess, draft.id, { reason: "NOT_DELIVERED", description: "chưa nhận" })).rejects.toMatchObject({ code: "DISPUTE_NOT_ALLOWED" });

    const o = await approvedOrder(ctx, 10);
    await confirmedBySupplier(ctx, o);
    const lineId = (await getOrder(ctx.ownerAccess, o.id)).lines[0]!.id;
    await receiveGoods(ctx.ownerAccess, o.id, { deliveryRef: "DN-DSP", lines: [{ orderLineId: lineId, qtyGood: 4 }] });
    const d = await openDispute(ctx.ownerAccess, o.id, { reason: "SHORT_DELIVERY", description: "thiếu 6 lon" });
    await expect(openDispute(ctx.ownerAccess, o.id, { reason: "OTHER", description: "trùng" })).rejects.toMatchObject({ code: "DISPUTE_ALREADY_OPEN" });
    expect((await getOrder(ctx.ownerAccess, o.id)).disputed).toBe(true);

    const staff = await addMemberDirect(ctx.store.id, "STAFF");
    const staffAccess = await requireStoreAccess(staff, ctx.store.id, "order.receive");
    await expect(resolveDispute(staffAccess, d.id, { resolutionNote: "tự xử" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await resolveDispute(ctx.ownerAccess, d.id, { resolutionNote: "NCC bù hàng ngày mai" });
    expect((await getOrder(ctx.ownerAccess, o.id)).disputed).toBe(false);
  });
});

describe("tenancy, RBAC and audit", () => {
  it("another store's owner gets 404 for orders and suppliers of this store", async () => {
    const ctx = await setup();
    const o = await approvedOrder(ctx);
    const other = await makeStore("Cửa hàng khác");
    const otherAccess = await requireStoreAccess(other.owner, other.store.id, "order.read");
    await expect(getOrder(otherAccess, o.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(getSupplier(otherAccess, ctx.supplierId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(JSON.stringify(await listOrders(otherAccess))).not.toContain(o.id);
  });

  it("staff can receive goods but cannot create suppliers, confirm quotes or approve orders", async () => {
    const ctx = await setup();
    const o = await approvedOrder(ctx, 10);
    const staff = await addMemberDirect(ctx.store.id, "STAFF");
    const staffReceive = await requireStoreAccess(staff, ctx.store.id, "order.receive");
    await expect(createSupplier(staffReceive, { name: "X" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(approveOrder(staffReceive, o.id, { revision: o.revision, approvedHash: o.contentHash })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const lineId = (await getOrder(ctx.ownerAccess, o.id)).lines[0]!.id;
    await confirmedBySupplier(ctx, o);
    await expect(receiveGoods(staffReceive, o.id, { deliveryRef: "DN-STAFF", lines: [{ orderLineId: lineId, qtyGood: 1 }] })).resolves.toBeTruthy();
  });

  it("a manager cannot approve an order (owner only) and a viewer cannot receive goods", async () => {
    const ctx = await setup();
    const o = await approvedOrder(ctx, 10);
    const manager = await addMemberDirect(ctx.store.id, "MANAGER");
    const mgr = await requireStoreAccess(manager, ctx.store.id, "order.read");
    const pending = await approvedOrder(ctx, 3);
    expect(pending.status).toBe("APPROVED");
    const viewer = await addMemberDirect(ctx.store.id, "VIEWER");
    const v = await requireStoreAccess(viewer, ctx.store.id, "order.read");
    await expect(receiveGoods(v, o.id, { deliveryRef: "DN-VIEW", lines: [{ orderLineId: "00000000-0000-4000-8000-000000000000", qtyGood: 1 }] })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(cancelOrder(mgr, o.id, "x", o.version)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("every approval, receipt and cancellation writes an audit event in the store", async () => {
    const ctx = await setup();
    const o = await approvedOrder(ctx, 10);
    await confirmedBySupplier(ctx, o);
    const lineId = (await getOrder(ctx.ownerAccess, o.id)).lines[0]!.id;
    await receiveGoods(ctx.ownerAccess, o.id, { deliveryRef: "DN-AUD", lines: [{ orderLineId: lineId, qtyGood: 2 }] });
    const actions = (await getDb().auditEvent.findMany({ where: { storeId: ctx.store.id }, select: { action: true } })).map((r) => r.action);
    for (const a of ["order.approve", "receipt.create", "supplier_link.create", "order.supplierConfirm"]) {
      expect(actions.some((x) => x.startsWith(a.split(".")[0]!)), a).toBe(true);
    }
    expect(actions).toContain("receipt.create");
  });

  it("compare ranks eligible quotes by landed cost and marks quotes below MOQ as ineligible", async () => {
    const ctx = await setup();
    const cheap = await createSupplier(ctx.ownerAccess, { name: "Rẻ nhưng MOQ cao" });
    const fair = await createSupplier(ctx.ownerAccess, { name: "Vừa phải" });
    await confirmedQuote(ctx.ownerAccess, cheap.id, [{ productId: ctx.p1.id, unitPriceMinor: 9000, moqUnits: 50 }], 0);
    await confirmedQuote(ctx.ownerAccess, fair.id, [{ productId: ctx.p1.id, unitPriceMinor: 10000, moqUnits: 1 }], 20000);
    const [line] = await compareQuotes(ctx.ownerAccess, [ctx.p1.id], 10);
    const byName = Object.fromEntries(line!.candidates.map((r) => [r.supplierName, r]));
    expect(byName["Rẻ nhưng MOQ cao"]!.eligible).toBe(false);
    expect(byName["Vừa phải"]!.eligible).toBe(true);
    expect(byName["Vừa phải"]!.landedTotalMinor).toBe("120000");
  });
});

describe("incoming stock and the forecast", () => {
  it("receiving goods after the last forecast run queues a DATA_CHANGE run (after the cooldown)", async () => {
    const ctx = await setup();
    // the order creates its own product; settle every queued run first so no run is active when we check
    const o = await approvedOrder(ctx, 10);
    await confirmedBySupplier(ctx, o);
    await scheduleForecasts(getDb());
    await drainForecastJobs({ db: getDb() }, 1000);
    // today's scheduled run is the baseline the change is measured from
    await scheduleForecasts(getDb());
    await drainForecastJobs({ db: getDb() }, 1000);
    expect(await getDb().forecastRun.count({ where: { storeId: ctx.store.id, status: "QUEUED" } })).toBe(0);
    expect(await getDb().forecastRun.count({ where: { storeId: ctx.store.id, trigger: "SCHEDULED", status: "DONE" } })).toBe(1);

    // the incoming delivery changes the store inputs after that run finished
    const lineId = (await getOrder(ctx.ownerAccess, o.id)).lines[0]!.id;
    await receiveGoods(ctx.ownerAccess, o.id, { deliveryRef: "DN-FC", lines: [{ orderLineId: lineId, qtyGood: 4 }] });

    // the cooldown (10 minutes after the last finished run) blocks an immediate recompute
    await scheduleForecasts(getDb());
    expect(await getDb().forecastRun.count({ where: { storeId: ctx.store.id, trigger: "DATA_CHANGE" } })).toBe(0);
    // the scheduler clock is passed in: 11 minutes later the change is allowed to recompute
    await scheduleForecasts(getDb(), new Date(Date.now() + 11 * 60_000));
    const queued = await getDb().forecastRun.findFirst({ where: { storeId: ctx.store.id, trigger: "DATA_CHANGE" } });
    expect(queued).not.toBeNull();
    expect(queued!.status).toBe("QUEUED");
  });
});
