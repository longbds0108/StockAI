import { randomUUID } from "node:crypto";
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { newObjectKey } from "@stockai/documents";
import { getDb } from "@/lib/server/db";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { createOrder, submitOrder, approveOrder, cancelOrder, closeOrder, flagOrderForReview, resumeOrderReview, getOrder, updateDraft } from "@/lib/server/services/orders";
import { createQuote, confirmQuote, getQuote } from "@/lib/server/services/quotes";
import { createSupplier } from "@/lib/server/services/suppliers";
import { recordCreditTerms } from "@/lib/server/services/payments";
import { receiveGoods, listIncoming } from "@/lib/server/services/receipts";
import { createSupplierLink, revokeSupplierLinks, viewSupplierLink, respondSupplierLink } from "@/lib/server/services/supplier-links";
import { addDeliveryProof, openDispute, uploadEvidence } from "@/lib/server/services/disputes";
import { confirmDocument, type ConfirmDocumentInput } from "@/lib/server/services/documents";
import { withStoreLock } from "@/lib/server/services/procurement-common";
import { recordDailySales } from "@/lib/server/services/sales";
import { proofHashOf, evidenceManifest, type ProofRecord } from "@/lib/server/procurement/evidence";
import { makeStore, makeProduct } from "./factories";
import { makeInvoicePng } from "@stockai/documents/fixtures";

/**
 * M3 hardening (ADR-003). Each test names the risk it covers. Data is synthetic; nothing here calls a wallet,
 * a contract or an external service.
 */

const DAY = 86_400_000;
const future = (days: number) => new Date(Date.now() + days * DAY).toISOString();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function setup(name = "Đại lý hardening") {
  const { store, owner } = await makeStore(name);
  const ownerAccess = await requireStoreAccess(owner, store.id, "order.approve");
  const supplier = await createSupplier(ownerAccess, { name: "Nhà cung cấp A", phone: "0900000001" });
  return { store, owner, ownerAccess, supplierId: supplier.id as string, supplierName: "Nhà cung cấp A" };
}
type Ctx = Awaited<ReturnType<typeof setup>>;

/**
 * A fresh product, quote and approved order per call (the one-open-order rule is per product). By default the
 * supplier has confirmed it too (goods can only be received after confirmation, spec B5/B6).
 */
async function approvedOrder(ctx: Ctx, qty = 10, price = 10000, confirmed = true) {
  const product = await makeProduct(ctx.owner, ctx.store.id, { baseUnit: "lon", packSize: 1 });
  const q = await createQuote(ctx.ownerAccess, { supplierId: ctx.supplierId, expiresAt: future(30), shippingFeeMinor: 0, lines: [{ productId: product.id, unitPriceMinor: price, moqUnits: 1, leadDays: 2 }] });
  await confirmQuote(ctx.ownerAccess, q.id, (await getQuote(ctx.ownerAccess, q.id)).version);
  let o = await createOrder(ctx.ownerAccess, { supplierId: ctx.supplierId, quoteId: q.id, lines: [{ productId: product.id, qtyOrdered: qty }] });
  o = await submitOrder(ctx.ownerAccess, o.id, o.version);
  let approved = await approveOrder(ctx.ownerAccess, o.id, { revision: o.revision, approvedHash: o.contentHash });
  if (confirmed) {
    await supplierAnswers(ctx, approved.id, "CONFIRMED");
    approved = await getOrder(ctx.ownerAccess, approved.id);
  }
  return { order: approved, productId: product.id, orderLineId: approved.lines[0]!.id };
}

async function supplierAnswers(ctx: Ctx, orderId: string, decision = "CONFIRMED") {
  const link = await createSupplierLink(ctx.ownerAccess, orderId, {});
  const token = link.url.split("#").pop()!;
  return { link, token, answer: await respondSupplierLink(token, { decision }) };
}

const onHand = async (storeId: string, productId: string) => {
  const agg = await getDb().inventoryMovement.aggregate({ where: { storeId, productId }, _sum: { delta: true } });
  return agg._sum.delta ?? 0;
};

/**
 * An OCR-read invoice ready for review, created directly (no OCR worker in these tests). Its lines are the
 * reviewer's view; confirmDocument does the real work.
 */
async function invoiceDraft(ctx: Ctx, lines: { productId: string; qty: number }[], invoiceNumber = `HD-${randomBytes(3).toString("hex")}`) {
  const db = getDb();
  const doc = await db.document.create({
    data: {
      storeId: ctx.store.id,
      objectKey: newObjectKey(ctx.store.id),
      sha256: randomBytes(32).toString("hex"),
      contentType: "application/pdf",
      sizeBytes: 1000,
      fileName: "hoa-don.pdf",
      source: "UPLOAD",
      status: "NEEDS_REVIEW",
      uploadedBy: ctx.ownerAccess.userId,
    },
  });
  const validatedJson = {
    documentType: "INVOICE",
    supplierName: ctx.supplierName,
    invoiceNumber,
    documentDate: "2026-12-20",
    totalMinor: null,
    shippingFeeMinor: null,
    provider: "test",
    ocrConfidence: 1,
    lines: lines.map((l, i) => ({
      rawName: `Dòng ${i + 1}`,
      qty: l.qty,
      unit: "lon",
      unitCostMinor: 10000,
      lineTotalMinor: 10000 * l.qty,
      evidence: "synthetic",
      confidence: 1,
      warnings: [],
      candidates: [],
      productId: l.productId,
      unitsPerUnit: 1,
      unitsKnown: true,
      include: true,
    })),
  };
  await db.extractionDraft.create({ data: { storeId: ctx.store.id, documentId: doc.id, provider: "test", rawJson: {}, validatedJson, status: "DRAFT", confidence: 1, errors: [] } });
  return { documentId: doc.id, invoiceNumber, validatedJson };
}

function invoicePayload(ctx: Ctx, d: { invoiceNumber: string }, lines: { productId: string; qty: number }[], extra: Partial<ConfirmDocumentInput> = {}): ConfirmDocumentInput {
  return {
    supplierName: ctx.supplierName,
    invoiceNumber: d.invoiceNumber,
    documentDate: "2026-12-20",
    totalMinor: null,
    shippingFeeMinor: null,
    lines: lines.map((l, i) => ({
      sourceIndex: i,
      rawName: `Dòng ${i + 1}`,
      productId: l.productId,
      qty: l.qty,
      unit: "lon",
      unitsPerUnit: 1,
      unitCostMinor: "10000",
      lineTotalMinor: String(10000 * l.qty),
      include: true,
    })),
    ...extra,
  };
}

async function confirmInvoice(ctx: Ctx, d: Awaited<ReturnType<typeof invoiceDraft>>, lines: { productId: string; qty: number }[], extra: Partial<ConfirmDocumentInput> = {}) {
  return confirmDocument(ctx.ownerAccess, d.documentId, invoicePayload(ctx, d, lines, extra), 1);
}

const movementsOf = (storeId: string, productId: string, sourceType?: "PURCHASE" | "DOCUMENT") =>
  getDb().inventoryMovement.count({ where: { storeId, productId, type: "RECEIPT", ...(sourceType ? { sourceType } : {}) } });

describe("invoice and goods receipt: one business delivery, one stock movement", () => {
  it("an invoice linked to an order adds no stock; the goods receipt is the only stock movement", async () => {
    const ctx = await setup();
    const { order, productId, orderLineId } = await approvedOrder(ctx, 10);
    const d = await invoiceDraft(ctx, [{ productId, qty: 10 }]);
    const res = await confirmInvoice(ctx, d, [{ productId, qty: 10 }], { purchaseOrderId: order.id });
    expect(res).toMatchObject({ movements: 0, receivedUnits: 0, linkedOrderId: order.id, stockFromInvoice: false });
    expect(await onHand(ctx.store.id, productId)).toBe(0);
    await receiveGoods(ctx.ownerAccess, order.id, { deliveryRef: "DN-1", lines: [{ orderLineId, qtyGood: 10 }] });
    expect(await onHand(ctx.store.id, productId)).toBe(10);
    expect(await movementsOf(ctx.store.id, productId)).toBe(1);
    expect(await movementsOf(ctx.store.id, productId, "DOCUMENT")).toBe(0);
  });

  it("an unlinked invoice that matches an open order is refused without a reason; nothing is written", async () => {
    const ctx = await setup();
    const { productId } = await approvedOrder(ctx, 10);
    const d = await invoiceDraft(ctx, [{ productId, qty: 10 }]);
    await expect(confirmInvoice(ctx, d, [{ productId, qty: 10 }])).rejects.toMatchObject({ code: "INVOICE_MATCHES_ORDER" });
    const doc = await getDb().document.findUniqueOrThrow({ where: { id: d.documentId } });
    expect(doc.status).toBe("NEEDS_REVIEW");
    expect(await onHand(ctx.store.id, productId)).toBe(0);
  });

  it("an unlinked invoice with a reason keeps its stock effect once; a receipt for it does not add the same goods again", async () => {
    const ctx = await setup();
    const { order, productId, orderLineId } = await approvedOrder(ctx, 10);
    const d = await invoiceDraft(ctx, [{ productId, qty: 10 }]);
    const res = await confirmInvoice(ctx, d, [{ productId, qty: 10 }], { unlinkedReason: "Hóa đơn đến trước, cùng một lô hàng" });
    expect(res).toMatchObject({ movements: 1, receivedUnits: 10, stockFromInvoice: true });
    expect(await onHand(ctx.store.id, productId)).toBe(10);
    // a plain receipt is refused: it would count the same goods a second time
    await expect(receiveGoods(ctx.ownerAccess, order.id, { deliveryRef: "DN-X", lines: [{ orderLineId, qtyGood: 10 }] })).rejects.toMatchObject({
      code: "INVOICE_ALREADY_IN_STOCK",
    });
    expect(await onHand(ctx.store.id, productId)).toBe(10);
    // the same receipt, acknowledged as already stocked by that invoice: recorded, no movement
    const ok = await receiveGoods(ctx.ownerAccess, order.id, { deliveryRef: "DN-X", goodsAlreadyStockedByInvoice: true, lines: [{ orderLineId, qtyGood: 10 }] });
    expect(ok.order.status).toBe("RECEIVED");
    expect(await onHand(ctx.store.id, productId)).toBe(10);
    expect(await movementsOf(ctx.store.id, productId, "PURCHASE")).toBe(0);
    expect(await movementsOf(ctx.store.id, productId, "DOCUMENT")).toBe(1);
  });

  it("the acknowledgement needs an exact quantity match and one invoice backs one receipt only", async () => {
    const ctx = await setup();
    const { order, productId, orderLineId } = await approvedOrder(ctx, 20);
    const d = await invoiceDraft(ctx, [{ productId, qty: 10 }]);
    await confirmInvoice(ctx, d, [{ productId, qty: 10 }], { unlinkedReason: "Hóa đơn của lô đầu tiên" });
    // the goods on this delivery were 8, not the 10 invoiced: refused, nothing stored
    await expect(
      receiveGoods(ctx.ownerAccess, order.id, { deliveryRef: "DN-8", goodsAlreadyStockedByInvoice: true, lines: [{ orderLineId, qtyGood: 8 }] }),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    const first = await receiveGoods(ctx.ownerAccess, order.id, { deliveryRef: "DN-10", goodsAlreadyStockedByInvoice: true, lines: [{ orderLineId, qtyGood: 10 }] });
    expect(first.order.lines[0]!.qtyReceived).toBe(10);
    // the invoice is used: a later delivery is a new receipt and adds its own stock
    const second = await receiveGoods(ctx.ownerAccess, order.id, { deliveryRef: "DN-B", lines: [{ orderLineId, qtyGood: 10 }] });
    expect(second.order.status).toBe("RECEIVED");
    expect(await onHand(ctx.store.id, productId)).toBe(20);
  });
});

describe("goods receipt under contention and partial delivery", () => {
  it("the same delivery note sent twice at the same time is recorded once", async () => {
    const ctx = await setup();
    const { order, productId, orderLineId } = await approvedOrder(ctx, 10);
    const input = { deliveryRef: "DN-SAME", lines: [{ orderLineId, qtyGood: 4 }] };
    const results = await Promise.allSettled([receiveGoods(ctx.ownerAccess, order.id, input), receiveGoods(ctx.ownerAccess, order.id, input)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r): r is PromiseRejectedResult => r.status === "rejected")!;
    expect(rejected.reason).toMatchObject({ code: "DUPLICATE_RECEIPT" });
    expect(await onHand(ctx.store.id, productId)).toBe(4);
    expect(await getDb().receipt.count({ where: { orderId: order.id } })).toBe(1);
  });

  it("two receivers with different delivery notes never stock more than the open quantity", async () => {
    const ctx = await setup();
    const { order, productId, orderLineId } = await approvedOrder(ctx, 10);
    const results = await Promise.allSettled([
      receiveGoods(ctx.ownerAccess, order.id, { deliveryRef: "DN-P", lines: [{ orderLineId, qtyGood: 7 }] }),
      receiveGoods(ctx.ownerAccess, order.id, { deliveryRef: "DN-Q", lines: [{ orderLineId, qtyGood: 7 }] }),
    ]);
    const ok = results.filter((r) => r.status === "fulfilled");
    expect(ok).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({ reason: { code: "RECEIPT_EXCEEDS_OPEN" } });
    expect(await onHand(ctx.store.id, productId)).toBe(7);
  });

  it("multiple partial receipts add up; the last one completes the order; one more unit is refused", async () => {
    const ctx = await setup();
    const { order, productId, orderLineId } = await approvedOrder(ctx, 10);
    await receiveGoods(ctx.ownerAccess, order.id, { deliveryRef: "DN-1", lines: [{ orderLineId, qtyGood: 4 }] });
    const second = await receiveGoods(ctx.ownerAccess, order.id, { deliveryRef: "DN-2", lines: [{ orderLineId, qtyGood: 3 }] });
    expect(second.orderStatus).toBe("PARTIALLY_RECEIVED");
    const last = await receiveGoods(ctx.ownerAccess, order.id, { deliveryRef: "DN-3", lines: [{ orderLineId, qtyGood: 3 }] });
    expect(last.orderStatus).toBe("RECEIVED");
    await expect(receiveGoods(ctx.ownerAccess, order.id, { deliveryRef: "DN-4", lines: [{ orderLineId, qtyGood: 1 }] })).rejects.toMatchObject({
      code: "INVALID_TRANSITION",
    });
    expect(await onHand(ctx.store.id, productId)).toBe(10);
  });

  it("over-delivery: good units beyond the order are refused; the extra is recorded as excess and never stocked", async () => {
    const ctx = await setup();
    const { order, productId, orderLineId } = await approvedOrder(ctx, 10);
    await expect(receiveGoods(ctx.ownerAccess, order.id, { deliveryRef: "DN-OVER", lines: [{ orderLineId, qtyGood: 12 }] })).rejects.toMatchObject({
      code: "RECEIPT_EXCEEDS_OPEN",
    });
    const ok = await receiveGoods(ctx.ownerAccess, order.id, { deliveryRef: "DN-EXC", lines: [{ orderLineId, qtyGood: 10, qtyExcess: 2 }] });
    expect(ok.order.status).toBe("RECEIVED");
    expect(await onHand(ctx.store.id, productId)).toBe(10);
    const line = await getDb().receiptLine.findFirstOrThrow({ where: { receipt: { orderId: order.id } } });
    expect(line.qtyExcess).toBe(2);
  });

  it("damaged and wrong units are recorded, not stocked, and are capped across all receipts of the line", async () => {
    const ctx = await setup();
    const { order, productId, orderLineId } = await approvedOrder(ctx, 10);
    const first = await receiveGoods(ctx.ownerAccess, order.id, { deliveryRef: "DN-D1", lines: [{ orderLineId, qtyGood: 6, qtyDamaged: 2, qtyWrong: 1 }] });
    expect(first.orderStatus).toBe("PARTIALLY_RECEIVED");
    expect(await onHand(ctx.store.id, productId)).toBe(6);
    // 3 already rejected; 8 more would make 11 rejected units for a line of 10: refused
    await expect(receiveGoods(ctx.ownerAccess, order.id, { deliveryRef: "DN-D2", lines: [{ orderLineId, qtyGood: 0, qtyDamaged: 8 }] })).rejects.toMatchObject({
      code: "RECEIPT_EXCEEDS_OPEN",
    });
    // the replacement for the rejected units is still open and can arrive
    const replacement = await receiveGoods(ctx.ownerAccess, order.id, { deliveryRef: "DN-D3", lines: [{ orderLineId, qtyGood: 4 }] });
    expect(replacement.orderStatus).toBe("RECEIVED");
    expect(await onHand(ctx.store.id, productId)).toBe(10);
  });

  it("a receipt cannot be sent with no quantities, and a line cannot appear twice", async () => {
    const ctx = await setup();
    const { order, orderLineId } = await approvedOrder(ctx, 10);
    await expect(receiveGoods(ctx.ownerAccess, order.id, { deliveryRef: "DN-0", lines: [{ orderLineId, qtyGood: 0 }] })).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
    });
    await expect(
      receiveGoods(ctx.ownerAccess, order.id, { deliveryRef: "DN-DUP", lines: [{ orderLineId, qtyGood: 1 }, { orderLineId, qtyGood: 1 }] }),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("cancel after a partial receipt is refused, also when the receipt held only rejected units", async () => {
    const ctx = await setup();
    const a = await approvedOrder(ctx, 10);
    await receiveGoods(ctx.ownerAccess, a.order.id, { deliveryRef: "DN-A", lines: [{ orderLineId: a.orderLineId, qtyGood: 3 }] });
    await expect(cancelOrder(ctx.ownerAccess, a.order.id, "Đổi ý", (await getOrder(ctx.ownerAccess, a.order.id)).version)).rejects.toMatchObject({
      code: "CANCEL_HAS_RECEIPTS",
    });
    const b = await approvedOrder(ctx, 10);
    await receiveGoods(ctx.ownerAccess, b.order.id, { deliveryRef: "DN-B", lines: [{ orderLineId: b.orderLineId, qtyGood: 0, qtyDamaged: 2 }] });
    await expect(cancelOrder(ctx.ownerAccess, b.order.id, "Đổi ý", (await getOrder(ctx.ownerAccess, b.order.id)).version)).rejects.toMatchObject({
      code: "CANCEL_HAS_RECEIPTS",
    });
  });

  it("review blocks receiving, resume reopens it, and closing short records the shortage", async () => {
    const ctx = await setup();
    const { order, productId, orderLineId } = await approvedOrder(ctx, 10);
    await receiveGoods(ctx.ownerAccess, order.id, { deliveryRef: "DN-R1", lines: [{ orderLineId, qtyGood: 5 }] });
    const reviewed = await flagOrderForReview(ctx.ownerAccess, order.id, "Hàng về thiếu, cần kiểm lại", (await getOrder(ctx.ownerAccess, order.id)).version);
    expect(reviewed.status).toBe("NEEDS_REVIEW");
    await expect(receiveGoods(ctx.ownerAccess, order.id, { deliveryRef: "DN-R2", lines: [{ orderLineId, qtyGood: 1 }] })).rejects.toMatchObject({
      code: "INVALID_TRANSITION",
    });
    const resumed = await resumeOrderReview(ctx.ownerAccess, order.id, reviewed.version);
    expect(resumed.status).toBe("PARTIALLY_RECEIVED");
    await flagOrderForReview(ctx.ownerAccess, order.id, "Vẫn thiếu 5 lon", resumed.version);
    await expect(closeOrder(ctx.ownerAccess, order.id, "Đã thống nhất nhận 5 lon")).rejects.toMatchObject({ code: "ORDER_NOT_SETTLED" });
    const due = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    await recordCreditTerms(ctx.ownerAccess, order.id, (await getOrder(ctx.ownerAccess, order.id)).version, { dueOn: due, note: "Trả sau 10 ngày" });
    const closed = await closeOrder(ctx.ownerAccess, order.id, "Đã thống nhất nhận 5 lon");
    expect(closed.status).toBe("CLOSED");
    expect(closed.lines[0]!.qtyShort).toBe(5);
    expect(await onHand(ctx.store.id, productId)).toBe(5);
  });

  it("incoming stock is counted once: received units leave onOrder, the open remainder stays", async () => {
    const ctx = await setup();
    const { order, productId, orderLineId } = await approvedOrder(ctx, 10);
    const before = await listIncoming(ctx.ownerAccess);
    expect(before.counted.find((c) => c.productId === productId)?.open).toBe(10);
    await receiveGoods(ctx.ownerAccess, order.id, { deliveryRef: "DN-I", lines: [{ orderLineId, qtyGood: 4 }] });
    const after = await listIncoming(ctx.ownerAccess);
    expect(after.counted.find((c) => c.productId === productId)?.open).toBe(6);
  });

  it("approval re-checks the content hash: a stale read is refused and a double approve cannot run twice", async () => {
    const ctx = await setup();
    const product = await makeProduct(ctx.owner, ctx.store.id, { baseUnit: "lon", packSize: 1 });
    const q = await createQuote(ctx.ownerAccess, { supplierId: ctx.supplierId, expiresAt: future(30), shippingFeeMinor: 0, lines: [{ productId: product.id, unitPriceMinor: 10000, moqUnits: 1, leadDays: 2 }] });
    await confirmQuote(ctx.ownerAccess, q.id, (await getQuote(ctx.ownerAccess, q.id)).version);
    let o = await createOrder(ctx.ownerAccess, { supplierId: ctx.supplierId, quoteId: q.id, lines: [{ productId: product.id, qtyOrdered: 5 }] });
    const readAt = o;
    // the forecast or the owner changes the draft after the approver read it
    o = await updateDraft(ctx.ownerAccess, o.id, o.version, { lines: [{ productId: product.id, qtyOrdered: 8 }] });
    o = await submitOrder(ctx.ownerAccess, o.id, o.version);
    await expect(approveOrder(ctx.ownerAccess, o.id, { revision: readAt.revision, approvedHash: readAt.contentHash })).rejects.toMatchObject({ code: "APPROVAL_STALE" });
    const ok = await approveOrder(ctx.ownerAccess, o.id, { revision: o.revision, approvedHash: o.contentHash });
    expect(ok.status).toBe("APPROVED");
    const again = await Promise.allSettled([approveOrder(ctx.ownerAccess, o.id, { revision: o.revision, approvedHash: o.contentHash })]);
    expect(again[0]).toMatchObject({ status: "rejected", reason: { code: "INVALID_TRANSITION" } });
  });
});

describe("supplier confirmation link security", () => {
  it("GET is read-only: viewing the link any number of times leaves the link row unchanged", async () => {
    const ctx = await setup();
    const { order } = await approvedOrder(ctx, 10, 10000, false);
    const link = await createSupplierLink(ctx.ownerAccess, order.id, {});
    const token = link.url.split("#").pop()!;
    const before = JSON.stringify(await getDb().supplierLink.findUniqueOrThrow({ where: { id: link.id } }));
    for (let i = 0; i < 3; i++) await viewSupplierLink(token);
    const after = JSON.stringify(await getDb().supplierLink.findUniqueOrThrow({ where: { id: link.id } }));
    expect(after).toBe(before);
    expect(await getDb().supplierConfirmation.count({ where: { linkId: link.id } })).toBe(0);
    expect((await getOrder(ctx.ownerAccess, order.id)).status).toBe("APPROVED");
  });

  it("the supplier view holds only this order: no budget, members, other orders or stock", async () => {
    const ctx = await setup();
    const { order } = await approvedOrder(ctx, 10, 10000, false);
    const link = await createSupplierLink(ctx.ownerAccess, order.id, {});
    const view = await viewSupplierLink(link.url.split("#").pop()!);
    // holdsFirst says only how this store pays: the supplier must not send goods before the money is held
    // needsWallet is only a yes or no: the order link never shows or changes a payout address (ADR-006 section 7)
    expect(Object.keys(view).sort()).toEqual(["answer", "escrow", "holdsFirst", "needsWallet", "order", "region", "state"]);
    expect(view.needsWallet).toBe(false); // this store pays outside the chain
    expect(view.escrow).toBeNull(); // this store pays outside the chain
    expect(Object.keys(view.order).sort()).toEqual(
      ["deliveryDeadline", "expectedDeliveryDate", "expiresAt", "lines", "number", "currency", "revision", "shippingFeeMinor", "status", "storeName", "subtotalMinor", "supplierName", "totalMinor"].sort(),
    );
    expect(Object.keys(view.region).sort()).toEqual(["currency", "language", "locale", "timezone", "unitSystem"]);
    expect(JSON.stringify(view)).not.toMatch(/budget|member|userId|onHand|customer/i);
  });

  it("answering once: a second answer (even a different one) returns the first answer and changes nothing", async () => {
    const ctx = await setup();
    const { order } = await approvedOrder(ctx, 10, 10000, false);
    const { token, answer } = await supplierAnswers(ctx, order.id, "CONFIRMED");
    expect(answer).toMatchObject({ replayed: false });
    const replay = await respondSupplierLink(token, { decision: "REJECTED" });
    expect(replay).toMatchObject({ replayed: true, decision: "CONFIRMED" });
    expect(await getDb().supplierConfirmation.count({ where: { orderId: order.id } })).toBe(1);
    expect((await getOrder(ctx.ownerAccess, order.id)).status).toBe("SUPPLIER_CONFIRMED");
  });

  it("two answers at the same moment: exactly one is recorded and both callers see the same answer", async () => {
    const ctx = await setup();
    const { order } = await approvedOrder(ctx, 10, 10000, false);
    const link = await createSupplierLink(ctx.ownerAccess, order.id, {});
    const token = link.url.split("#").pop()!;
    const results = await Promise.allSettled([respondSupplierLink(token, { decision: "CONFIRMED" }), respondSupplierLink(token, { decision: "REJECTED" })]);
    const fulfilled = results.filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof respondSupplierLink>>> => r.status === "fulfilled");
    expect(fulfilled.length).toBeGreaterThanOrEqual(1);
    const decisions = new Set(fulfilled.map((r) => r.value.decision));
    expect(decisions.size).toBe(1);
    expect(await getDb().supplierConfirmation.count({ where: { linkId: link.id } })).toBe(1);
  });

  it("expired, revoked and stale links are refused with a specific code and change nothing", async () => {
    const ctx = await setup();
    const a = await approvedOrder(ctx, 10, 10000, false);
    const expiring = await createSupplierLink(ctx.ownerAccess, a.order.id, {});
    await getDb().supplierLink.update({ where: { id: expiring.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await expect(respondSupplierLink(expiring.url.split("#").pop()!, { decision: "CONFIRMED" })).rejects.toMatchObject({ code: "LINK_EXPIRED" });

    const b = await approvedOrder(ctx, 10, 10000, false);
    const revoked = await createSupplierLink(ctx.ownerAccess, b.order.id, {});
    await revokeSupplierLinks(ctx.ownerAccess, b.order.id);
    await expect(respondSupplierLink(revoked.url.split("#").pop()!, { decision: "CONFIRMED" })).rejects.toMatchObject({ code: "LINK_REVOKED" });

    const c = await approvedOrder(ctx, 10, 10000, false);
    const stale = await createSupplierLink(ctx.ownerAccess, c.order.id, {});
    await getOrder(ctx.ownerAccess, c.order.id);
    await cancelOrder(ctx.ownerAccess, c.order.id, "Khách hủy trước khi NCC trả lời", (await getOrder(ctx.ownerAccess, c.order.id)).version);
    await expect(respondSupplierLink(stale.url.split("#").pop()!, { decision: "CONFIRMED" })).rejects.toMatchObject({ code: "LINK_STALE" });
    expect(await getDb().supplierConfirmation.count({ where: { orderId: { in: [a.order.id, b.order.id, c.order.id] } } })).toBe(0);
  });

  it("the raw token is never stored: not in the link row, the order events or the audit log", async () => {
    const ctx = await setup();
    const { order } = await approvedOrder(ctx, 10, 10000, false);
    const link = await createSupplierLink(ctx.ownerAccess, order.id, {});
    const token = link.url.split("#").pop()!;
    await respondSupplierLink(token, { decision: "CONFIRMED" });
    const db = getDb();
    const rows = await db.$queryRaw<{ n: bigint }[]>`
      SELECT (
        SELECT count(*) FROM supplier_links WHERE token_hash LIKE ${"%" + token + "%"}
      ) + (
        SELECT count(*) FROM audit_events
        WHERE coalesce(resource_id, '') LIKE ${"%" + token + "%"} OR coalesce(request_id, '') LIKE ${"%" + token + "%"}
           OR coalesce(before_hash, '') LIKE ${"%" + token + "%"} OR coalesce(after_hash, '') LIKE ${"%" + token + "%"}
      ) + (
        SELECT count(*) FROM order_events WHERE coalesce(note, '') LIKE ${"%" + token + "%"}
      ) AS n`;
    expect(Number(rows[0]!.n)).toBe(0);
  });

  it("the public answer only accepts a token of the right shape; a wrong token gets LINK_INVALID", async () => {
    await expect(respondSupplierLink("short", { decision: "CONFIRMED" })).rejects.toMatchObject({ code: "LINK_INVALID" });
    await expect(viewSupplierLink("x".repeat(43))).rejects.toMatchObject({ code: "LINK_INVALID" });
  });
});

describe("delivery evidence", () => {
  it("a proof hash is reproducible from the stored row (same bytes on any machine)", async () => {
    const ctx = await setup();
    const { order } = await approvedOrder(ctx, 10);
    const proof = await addDeliveryProof(ctx.ownerAccess, order.id, { kind: "NOTE", note: "Người nhận ký đủ" });
    const row = await getDb().deliveryProof.findUniqueOrThrow({ where: { id: proof.id } });
    const recomputed = proofHashOf({
      orderId: row.orderId,
      kind: row.kind as ProofRecord["kind"],
      documentSha256: row.documentSha256,
      trackingNumber: row.trackingNumber,
      note: row.note,
      recordedBy: row.recordedBy,
      at: row.at,
    });
    expect(row.proofHash).toBe(recomputed);
    expect(row.manifestVersion).toBe(1);
  });

  it("evidence files are immutable: content cannot be swapped and an evidence file cannot be deleted", async () => {
    const ctx = await setup();
    const png = await makeInvoicePng(["Bien ban giao hang (SYNTHETIC)", "Ma phieu: TEST-0001"]);
    const up = await uploadEvidence(ctx.ownerAccess, { bytes: png, fileName: "hang-ve.png" });
    const db = getDb();
    await expect(db.document.update({ where: { id: up.id }, data: { sha256: "0".repeat(64) } })).rejects.toThrow(/immutable/);
    await expect(db.document.delete({ where: { id: up.id } })).rejects.toThrow(/cannot be deleted/);
    const doc = await db.document.findUniqueOrThrow({ where: { id: up.id } });
    expect(doc.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("delivery proofs are append-only", async () => {
    const ctx = await setup();
    const { order } = await approvedOrder(ctx, 10);
    const proof = await addDeliveryProof(ctx.ownerAccess, order.id, { kind: "TRACKING", trackingNumber: "VD-123456" });
    await expect(getDb().deliveryProof.update({ where: { id: proof.id }, data: { note: "sửa" } })).rejects.toThrow(/append-only/);
    await expect(getDb().deliveryProof.delete({ where: { id: proof.id } })).rejects.toThrow(/append-only/);
  });

  it("a dispute freezes the evidence it opened with; later proofs are new records and do not change the freeze", async () => {
    const ctx = await setup();
    const { order } = await approvedOrder(ctx, 10);
    await addDeliveryProof(ctx.ownerAccess, order.id, { kind: "NOTE", note: "Giao lúc 9h" });
    const d = await openDispute(ctx.ownerAccess, order.id, { reason: "SHORT_DELIVERY", description: "Thiếu 3 lon so với đơn" });
    const dispute = await getDb().dispute.findUniqueOrThrow({ where: { id: d.id } });
    expect(dispute.evidenceCount).toBe(1);
    const atOpen = await getDb().deliveryProof.findMany({ where: { orderId: order.id }, select: { proofHash: true, kind: true, documentSha256: true, at: true } });
    const manifest = evidenceManifest(order.id, atOpen.map((p) => ({ proofHash: p.proofHash, kind: p.kind as ProofRecord["kind"], documentSha256: p.documentSha256, at: p.at.toISOString() })));
    expect(dispute.evidenceHash).toBe(manifest.evidenceHash);

    await addDeliveryProof(ctx.ownerAccess, order.id, { kind: "NOTE", note: "Thêm sau khi mở tranh chấp" });
    const again = await getDb().dispute.findUniqueOrThrow({ where: { id: d.id } });
    expect(again.evidenceHash).toBe(dispute.evidenceHash);
    expect(again.evidenceCount).toBe(1);
    await expect(getDb().dispute.update({ where: { id: d.id }, data: { evidenceHash: "f".repeat(64) } })).rejects.toThrow(/frozen/);
  });
});

describe("store lock: bounded waiting, no pool exhaustion", () => {
  it("a store held by another transaction gives BUSY after the wait limit, not a 500 or a hang", async () => {
    const ctx = await setup();
    const holder = getDb().$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.store.id}))`;
      await sleep(1200);
    });
    await sleep(100);
    const started = Date.now();
    await expect(withStoreLock(ctx.store.id, async () => "ran", { waitMs: 300 })).rejects.toMatchObject({ code: "BUSY" });
    expect(Date.now() - started).toBeLessThan(1500);
    await holder;
    await expect(withStoreLock(ctx.store.id, async () => "ran", { waitMs: 300 })).resolves.toBe("ran");
  });

  it("forty writers on one store all finish within the limit (no P2028 from pool starvation)", async () => {
    const ctx = await setup();
    const runs = Array.from({ length: 40 }, () =>
      withStoreLock(ctx.store.id, async (tx) => {
        await tx.$queryRaw`SELECT 1`;
        await sleep(5);
        return "ok";
      }),
    );
    const results = await Promise.allSettled(runs);
    const failed = results.filter((r) => r.status === "rejected").map((r) => (r as PromiseRejectedResult).reason);
    expect(failed.map((e) => e?.code ?? e?.message)).toEqual([]);
  });
});

describe("M4 interface: data model only (no contract, no transaction)", () => {
  async function verifiedWallet(ctx: Ctx, verified: boolean) {
    return getDb().supplierWallet.create({
      data: {
        storeId: ctx.store.id,
        supplierId: ctx.supplierId,
        address: "0x" + randomBytes(20).toString("hex"),
        status: verified ? "VERIFIED" : "UNVERIFIED",
        verificationMethod: verified ? "SIGNED_CHALLENGE" : null,
        verifiedAt: verified ? new Date() : null,
      },
    });
  }
  const vaultOf = async (ctx: Ctx) => {
    const a = () => "0x" + randomUUID().replaceAll("-", "").padEnd(40, "0");
    return (
      (await getDb().chainVault.findUnique({ where: { storeId: ctx.store.id } })) ??
      getDb().chainVault.create({ data: { storeId: ctx.store.id, chainId: 5042002, address: a(), factory: a(), owner: a(), executor: a(), resolver: a(), deploymentTx: "0x" + "0".repeat(64), deployBlock: 1n, nextBlock: 1n } })
    );
  };
  const hash32 = () => "0x" + (randomUUID() + randomUUID()).replaceAll("-", "");
  const escrowInput = async (ctx: Ctx, order: { id: string; number: string; revision: number; contentHash: string }, walletId: string, amount: bigint) => ({
    vaultId: (await vaultOf(ctx)).id,
    chainOrderId: hash32(),
    salt: hash32(),
    termsHash: hash32(),
    authorizationExpiry: new Date(Date.now() + DAY),
    storeId: ctx.store.id,
    orderId: order.id,
    orderNumber: order.number,
    orderRevision: order.revision,
    contentHash: order.contentHash,
    buyerWallet: "0x" + "1".repeat(40),
    supplierWalletId: walletId,
    paymentAsset: "USDC",
    paymentDecimals: 6,
    chainId: 5042002,
    paymentAmountUnits: amount,
    confirmationDeadline: new Date(Date.now() + DAY),
    shippingDeadline: new Date(Date.now() + 2 * DAY),
    inspectionDeadline: new Date(Date.now() + 3 * DAY),
    createdBy: ctx.ownerAccess.userId,
  });

  it("escrow terms need a verified supplier wallet, Arc Testnet, USDC with 6 decimals and integer micro-units", async () => {
    const ctx = await setup();
    const { order } = await approvedOrder(ctx, 10);
    const unverified = await verifiedWallet(ctx, false);
    await expect(getDb().escrowTerm.create({ data: await escrowInput(ctx, order, unverified.id, 1_000_000n) })).rejects.toThrow(/not verified/);
    const wallet = await verifiedWallet(ctx, true);
    await expect(getDb().escrowTerm.create({ data: { ...(await escrowInput(ctx, order, wallet.id, 1_000_000n)), chainId: 1 } })).rejects.toThrow();
    await expect(getDb().escrowTerm.create({ data: { ...(await escrowInput(ctx, order, wallet.id, 1_000_000n)), paymentAsset: "ETH" } })).rejects.toThrow();
    await expect(getDb().escrowTerm.create({ data: await escrowInput(ctx, order, wallet.id, 0n) })).rejects.toThrow();
    const ok = await getDb().escrowTerm.create({ data: await escrowInput(ctx, order, wallet.id, 1_000_000n) });
    expect(ok.paymentAmountUnits).toBe(1_000_000n);
  });

  it("once escrow terms exist, the order's parties and amounts and the append-only terms cannot change", async () => {
    const ctx = await setup();
    const { order } = await approvedOrder(ctx, 10);
    const wallet = await verifiedWallet(ctx, true);
    const terms = await getDb().escrowTerm.create({ data: await escrowInput(ctx, order, wallet.id, 2_500_000n) });
    await expect(getDb().purchaseOrder.update({ where: { id: order.id }, data: { totalMinor: 1n } })).rejects.toThrow(/locked by escrow/);
    await expect(getDb().purchaseOrderLine.update({ where: { id: order.lines[0]!.id }, data: { qtyOrdered: 99 } })).rejects.toThrow(/locked by escrow/);
    await expect(getDb().escrowTerm.update({ where: { id: terms.id }, data: { paymentAmountUnits: 1n } })).rejects.toThrow(/append-only/);
    await expect(getDb().escrowTerm.delete({ where: { id: terms.id } })).rejects.toThrow(/append-only/);
  });
});

describe("daily sales share the store lock with purchasing", () => {
  const yesterday = () => new Date(Date.now() - DAY).toISOString().slice(0, 10);

  it("eight submissions of the same product and day at the same moment: one is recorded, the rest get DAILY_SALE_EXISTS (never P2028)", async () => {
    const ctx = await setup();
    const product = await makeProduct(ctx.owner, ctx.store.id, { baseUnit: "lon", packSize: 1 });
    const date = yesterday();
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, () => recordDailySales(ctx.ownerAccess, { date, deductStock: false, lines: [{ productId: product.id, qty: 3 }] })),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const codes = results.filter((r): r is PromiseRejectedResult => r.status === "rejected").map((r) => (r.reason as { code?: string }).code);
    expect(codes).toEqual(Array(7).fill("DAILY_SALE_EXISTS"));
    expect(await getDb().dailySale.count({ where: { storeId: ctx.store.id, productId: product.id } })).toBe(1);
  });

  it("sales for different products on the same day all record, and purchasing on the same store still works meanwhile", async () => {
    const ctx = await setup();
    const { order, orderLineId } = await approvedOrder(ctx, 10);
    const products = await Promise.all(Array.from({ length: 6 }, () => makeProduct(ctx.owner, ctx.store.id, { baseUnit: "lon", packSize: 1 })));
    const date = yesterday();
    const results = await Promise.allSettled([
      ...products.map((p) => recordDailySales(ctx.ownerAccess, { date, deductStock: false, lines: [{ productId: p.id, qty: 2 }] })),
      receiveGoods(ctx.ownerAccess, order.id, { deliveryRef: "DN-MIX", lines: [{ orderLineId, qtyGood: 10 }] }),
    ]);
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    expect(await getDb().dailySale.count({ where: { storeId: ctx.store.id, date: new Date(`${date}T00:00:00Z`) } })).toBe(6);
  });
});

describe("a confirmed order cannot be edited directly", () => {
  it("after approval (and after the supplier confirmed) the draft edit is refused and the order does not change", async () => {
    const ctx = await setup();
    for (const confirmed of [false, true]) {
      const { order, productId } = await approvedOrder(ctx, 10, 10000, confirmed);
      const before = await getOrder(ctx.ownerAccess, order.id);
      await expect(
        updateDraft(ctx.ownerAccess, order.id, before.version, { lines: [{ productId, qtyOrdered: 99 }] }),
      ).rejects.toMatchObject({ code: "ORDER_NOT_EDITABLE" });
      const after = await getOrder(ctx.ownerAccess, order.id);
      expect(after.version).toBe(before.version);
      expect(after.revision).toBe(before.revision);
      expect(after.lines[0]!.qtyOrdered).toBe(10);
      expect(after.contentHash).toBe(before.contentHash);
    }
  });
});
