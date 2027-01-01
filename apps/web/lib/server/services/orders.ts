import { randomUUID } from "node:crypto";
import { AppError, zonedTime } from "@stockai/shared";
import type { Prisma } from "@stockai/db";
import { getDb } from "../db";
import { hasPermission, isUuid, type StoreAccess } from "../permissions/access";
import { LIVE_RESOLVER_LINK, liveResolverLink } from "../procurement/links";
import { recordAudit } from "./audit";
import { assertWithinBudget } from "./budget";
import { assertNoLiveEscrow, escrowOf } from "./escrow";
import { addDaysYmd, withStoreLock, requireSupplierRow, type Tx } from "./procurement-common";
import { assertSettledForClose, paymentEntriesOut, paymentOf, seesPayments } from "./payments";
import { storeToday } from "./sales";
import {
  contentHash,
  isEditable,
  isInbound,
  isOpen,
  nextStatus,
  OPEN_ORDER_STATUSES,
  type OrderAction,
  type OrderContent,
  type OrderStatus,
} from "../procurement/state";
import { amountOut, qtyFromInput, readAmount, usdcOnly } from "../procurement/money";
import { settlementOf } from "../procurement/settlement";
import type { ChangeProposal } from "./supplier-links";

/** Purchase orders (spec B3). Prices are snapshotted from a confirmed quote; approval binds the content hash. */

export type OrderLineRequest = { productId: string; qtyOrdered: unknown };

type Ctx = { requestId?: string; source?: "APP" | "SUPPLIER_LINK" | "OWNER_PHONE" | "SYSTEM" };

function requireOrderPerm(access: StoreAccess, permission: Parameters<typeof hasPermission>[1]) {
  if (!hasPermission(access, permission)) throw new AppError("FORBIDDEN", "You do not have permission for this action");
}

export async function loadOrder(tx: Tx, storeId: string, orderId: string) {
  if (!isUuid(orderId)) throw new AppError("NOT_FOUND", "Order not found");
  const o = await tx.purchaseOrder.findFirst({ where: { id: orderId, storeId }, include: { lines: true } });
  if (!o) throw new AppError("NOT_FOUND", "Order not found");
  return o;
}

/** Quote must be confirmed and unexpired; a superseded quote means the price has changed since the order was made. */
export function assertQuoteUsable(q: { status: string; expiresAt: Date }) {
  if (q.status === "SUPERSEDED") throw new AppError("QUOTE_SUPERSEDED", "A newer quote replaced this price. Create the order again or choose the new quote.");
  if (q.status !== "CONFIRMED") throw new AppError("QUOTE_NOT_CONFIRMED", "The quote is not confirmed yet");
  if (q.expiresAt.getTime() <= Date.now()) throw new AppError("QUOTE_EXPIRED", "The quote has expired");
}

/** One open order per product per store (spec B5): a second open order for the same product is refused. */
export async function assertNoDuplicateOpen(tx: Tx, storeId: string, productIds: string[], excludeOrderId?: string) {
  const clash = await tx.purchaseOrderLine.findFirst({
    where: {
      storeId,
      productId: { in: productIds },
      order: { status: { in: [...OPEN_ORDER_STATUSES] }, ...(excludeOrderId ? { id: { not: excludeOrderId } } : {}) },
    },
    include: { order: { select: { id: true, number: true } } },
  });
  if (clash) {
    throw new AppError("DUPLICATE_OPEN_ORDER", "This product is already on an open order", {
      productId: clash.productId,
      orderId: clash.order.id,
      orderNumber: clash.order.number,
    });
  }
}

type BuiltLine = { productId: string; quoteLineId: string; qtyOrdered: number; unitPriceMinor: bigint; moqUnits: number; leadDays: number; lineTotalMinor: bigint };

/** Builds priced lines from a usable quote; checks MOQ and that every product is priced on that quote. */
async function buildLines(tx: Tx, quoteId: string, requested: OrderLineRequest[]) {
  const quote = await tx.quote.findUniqueOrThrow({ where: { id: quoteId }, include: { lines: true } });
  assertQuoteUsable(quote);
  usdcOnly(quote.currency);
  if (requested.length === 0) throw new AppError("VALIDATION_FAILED", "An order needs at least one line", [{ path: "lines", message: "Required" }]);
  const seen = new Set<string>();
  const lines: BuiltLine[] = [];
  for (const [i, r] of requested.entries()) {
    if (!isUuid(r.productId)) throw new AppError("VALIDATION_FAILED", "Unknown product", [{ path: `lines.${i}.productId`, message: "Unknown product" }]);
    if (seen.has(r.productId)) throw new AppError("VALIDATION_FAILED", "A product appears twice", [{ path: `lines.${i}.productId`, message: "Duplicate" }]);
    seen.add(r.productId);
    const qty = qtyFromInput(r.qtyOrdered, `lines.${i}.qtyOrdered`);
    const ql = quote.lines.find((l) => l.productId === r.productId);
    if (!ql) throw new AppError("VALIDATION_FAILED", "This product is not priced on the chosen quote", [{ path: `lines.${i}.productId`, message: "Not on quote" }]);
    if (qty < ql.moqUnits) throw new AppError("BELOW_MOQ", "The quantity is below the supplier's minimum order", { productId: r.productId, moqUnits: ql.moqUnits, qtyOrdered: qty });
    lines.push({
      productId: r.productId,
      quoteLineId: ql.id,
      qtyOrdered: qty,
      unitPriceMinor: ql.unitPriceMinor,
      moqUnits: ql.moqUnits,
      leadDays: ql.leadDays,
      lineTotalMinor: ql.unitPriceMinor * BigInt(qty),
    });
  }
  const subtotalMinor = lines.reduce((s, l) => s + l.lineTotalMinor, 0n);
  return { quote, currency: quote.currency, lines, subtotalMinor, shippingFeeMinor: quote.shippingFeeMinor, totalMinor: subtotalMinor + quote.shippingFeeMinor };
}

function defaultDates(storeToday_: string, timezone: string, lines: BuiltLine[], expected?: string | null, deadline?: string | null) {
  const maxLead = lines.reduce((m, l) => Math.max(m, l.leadDays), 0);
  const expectedDeliveryDate = expected ?? addDaysYmd(storeToday_, maxLead);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expectedDeliveryDate)) throw new AppError("VALIDATION_FAILED", "Date must be YYYY-MM-DD", [{ path: "expectedDeliveryDate", message: "Invalid date" }]);
  // default deadline: two days after the expected date, end of day in the store's time zone
  const deliveryDeadline = deadline ? new Date(deadline) : zonedTime(addDaysYmd(expectedDeliveryDate, 2), "23:59", timezone);
  if (Number.isNaN(deliveryDeadline.getTime())) throw new AppError("VALIDATION_FAILED", "Deadline is invalid", [{ path: "deliveryDeadline", message: "Invalid date" }]);
  return { expectedDeliveryDate, deliveryDeadline };
}

export type CreateOrderInput = {
  supplierId: string;
  quoteId: string;
  lines: OrderLineRequest[];
  expectedDeliveryDate?: string | null;
  deliveryDeadline?: string | null;
  note?: string | null;
  /** what the person saw; checked against the server total */
  expectedTotalMinor?: unknown;
  sourceRunId?: string | null;
};

async function insertOrder(tx: Tx, access: StoreAccess, input: CreateOrderInput, ctx: Ctx) {
  const supplier = await requireSupplierRow(tx, access.storeId, input.supplierId);
  if (supplier.status !== "ACTIVE") throw new AppError("VALIDATION_FAILED", "The supplier is inactive", [{ path: "supplierId", message: "Inactive" }]);
  if (!isUuid(input.quoteId)) throw new AppError("NOT_FOUND", "Quote not found");
  const quoteRow = await tx.quote.findFirst({ where: { id: input.quoteId, storeId: access.storeId }, select: { supplierId: true } });
  if (!quoteRow) throw new AppError("NOT_FOUND", "Quote not found");
  if (quoteRow.supplierId !== supplier.id) throw new AppError("VALIDATION_FAILED", "The quote belongs to another supplier", [{ path: "quoteId", message: "Other supplier" }]);
  const built = await buildLines(tx, input.quoteId, input.lines);
  await assertNoDuplicateOpen(tx, access.storeId, built.lines.map((l) => l.productId));
  const expected = readAmount(input, "expectedTotal");
  if (expected !== undefined && expected !== built.totalMinor) {
    throw new AppError("VALIDATION_FAILED", "The total does not match the server calculation", {
      ...amountOut("expectedTotal", expected),
      ...amountOut("serverTotal", built.totalMinor),
    });
  }
  const { timezone } = await tx.store.findUniqueOrThrow({ where: { id: access.storeId }, select: { timezone: true } });
  const today = storeToday(timezone);
  const dates = defaultDates(today, timezone, built.lines, input.expectedDeliveryDate, input.deliveryDeadline);
  const number = `PO-${today.replaceAll("-", "")}-${randomUUID().slice(0, 6).toUpperCase()}`;
  const order = await tx.purchaseOrder.create({
    data: {
      storeId: access.storeId,
      number,
      supplierId: supplier.id,
      quoteId: input.quoteId,
      status: "DRAFT",
      revision: 1,
      currency: built.currency,
      subtotalMinor: built.subtotalMinor,
      shippingFeeMinor: built.shippingFeeMinor,
      totalMinor: built.totalMinor,
      expectedDeliveryDate: new Date(`${dates.expectedDeliveryDate}T00:00:00Z`),
      deliveryDeadline: dates.deliveryDeadline,
      sourceRunId: input.sourceRunId ?? null,
      note: input.note?.trim().slice(0, 500) || null,
      createdBy: access.userId,
      lines: {
        create: built.lines.map((l) => ({
          productId: l.productId,
          quoteLineId: l.quoteLineId,
          qtyOrdered: l.qtyOrdered,
          unitPriceMinor: l.unitPriceMinor,
          moqUnits: l.moqUnits,
          leadDays: l.leadDays,
          lineTotalMinor: l.lineTotalMinor,
        })),
      },
    },
  });
  await tx.orderEvent.create({ data: { storeId: access.storeId, orderId: order.id, fromStatus: null, toStatus: "DRAFT", action: "create", source: ctx.source ?? "APP", actorId: access.userId } });
  await recordAudit(tx, {
    storeId: access.storeId,
    actorId: access.userId,
    action: "order.create",
    resource: "purchase_order",
    resourceId: order.id,
    after: { number, supplierId: supplier.id, quoteId: input.quoteId, lines: built.lines.length, currency: built.currency, ...amountOut("total", built.totalMinor) },
    requestId: ctx.requestId,
  });
  return order.id;
}

export async function createOrder(access: StoreAccess, input: CreateOrderInput, ctx: Ctx = {}) {
  requireOrderPerm(access, "order.create");
  return withStoreLock(access.storeId, async (tx) => {
    const id = await insertOrder(tx, access, input, ctx);
    return getOrder(access, id, tx);
  });
}

/** Revision-checked edit of a DRAFT: replaces lines and/or moves to another confirmed quote of the same supplier. */
export async function updateDraft(
  access: StoreAccess,
  orderId: string,
  expectedVersion: number,
  patch: { lines?: OrderLineRequest[]; quoteId?: string; expectedDeliveryDate?: string | null; deliveryDeadline?: string | null; note?: string | null },
  ctx: Ctx = {},
) {
  requireOrderPerm(access, "order.create");
  return withStoreLock(access.storeId, async (tx) => {
    const o = await loadOrder(tx, access.storeId, orderId);
    if (o.version !== expectedVersion) throw new AppError("VERSION_CONFLICT", "The order was changed. Reload and try again.");
    if (!isEditable(o.status)) throw new AppError("ORDER_NOT_EDITABLE", "Only a draft order can be changed", { status: o.status });
    const quoteId = patch.quoteId ?? o.quoteId;
    const quoteRow = await tx.quote.findFirst({ where: { id: quoteId, storeId: access.storeId }, select: { supplierId: true } });
    if (!quoteRow) throw new AppError("NOT_FOUND", "Quote not found");
    if (quoteRow.supplierId !== o.supplierId) throw new AppError("VALIDATION_FAILED", "The quote belongs to another supplier", [{ path: "quoteId", message: "Other supplier" }]);
    const requested: OrderLineRequest[] = patch.lines ?? o.lines.map((l) => ({ productId: l.productId, qtyOrdered: l.qtyOrdered }));
    const built = await buildLines(tx, quoteId, requested);
    await assertNoDuplicateOpen(tx, access.storeId, built.lines.map((l) => l.productId), o.id);
    const { timezone } = await tx.store.findUniqueOrThrow({ where: { id: access.storeId }, select: { timezone: true } });
    const dates = defaultDates(
      storeToday(timezone),
      timezone,
      built.lines,
      patch.expectedDeliveryDate ?? o.expectedDeliveryDate.toISOString().slice(0, 10),
      patch.deliveryDeadline ?? o.deliveryDeadline.toISOString(),
    );
    await tx.purchaseOrderLine.deleteMany({ where: { orderId: o.id, storeId: access.storeId } });
    await tx.purchaseOrderLine.createMany({
      data: built.lines.map((l) => ({
        storeId: access.storeId,
        orderId: o.id,
        productId: l.productId,
        quoteLineId: l.quoteLineId,
        qtyOrdered: l.qtyOrdered,
        unitPriceMinor: l.unitPriceMinor,
        moqUnits: l.moqUnits,
        leadDays: l.leadDays,
        lineTotalMinor: l.lineTotalMinor,
      })),
    });
    const res = await tx.purchaseOrder.updateMany({
      where: { id: o.id, storeId: access.storeId, version: expectedVersion, status: "DRAFT" },
      data: {
        quoteId,
        currency: built.currency,
        subtotalMinor: built.subtotalMinor,
        shippingFeeMinor: built.shippingFeeMinor,
        totalMinor: built.totalMinor,
        expectedDeliveryDate: new Date(`${dates.expectedDeliveryDate}T00:00:00Z`),
        deliveryDeadline: dates.deliveryDeadline,
        note: patch.note === undefined ? o.note : patch.note?.trim().slice(0, 500) || null,
        revision: { increment: 1 },
        version: { increment: 1 },
      },
    });
    if (res.count !== 1) throw new AppError("VERSION_CONFLICT", "The order was changed. Reload and try again.");
    await recordAudit(tx, {
      storeId: access.storeId,
      actorId: access.userId,
      action: "order.update",
      resource: "purchase_order",
      resourceId: o.id,
      before: { revision: o.revision, currency: o.currency, ...amountOut("total", o.totalMinor) },
      after: { revision: o.revision + 1, currency: built.currency, ...amountOut("total", built.totalMinor), quoteId },
      requestId: ctx.requestId,
    });
    return getOrder(access, o.id, tx);
  });
}

/** Moves an order along the state machine. The row update is guarded by the current status (no lost updates). */
export async function transition(
  tx: Tx,
  o: { id: string; storeId: string; status: OrderStatus; number: string },
  action: OrderAction,
  opts: { source: "APP" | "SUPPLIER_LINK" | "OWNER_PHONE" | "SYSTEM"; actorId: string | null; note?: string | null; requestId?: string; data?: Prisma.PurchaseOrderUpdateManyMutationInput },
): Promise<OrderStatus> {
  const to = nextStatus(o.status, action);
  const res = await tx.purchaseOrder.updateMany({
    where: { id: o.id, storeId: o.storeId, status: o.status },
    data: { status: to, version: { increment: 1 }, ...(opts.data ?? {}) },
  });
  if (res.count !== 1) throw new AppError("VERSION_CONFLICT", "The order was changed. Reload and try again.");
  await tx.orderEvent.create({
    data: { storeId: o.storeId, orderId: o.id, fromStatus: o.status, toStatus: to, action, source: opts.source, actorId: opts.actorId, note: opts.note ?? null },
  });
  await recordAudit(tx, {
    storeId: o.storeId,
    actorId: opts.actorId,
    action: `order.${action}`,
    resource: "purchase_order",
    resourceId: o.id,
    before: { status: o.status },
    after: { status: to },
    requestId: opts.requestId,
  });
  return to;
}

export async function submitOrder(access: StoreAccess, orderId: string, expectedVersion: number, ctx: Ctx = {}) {
  requireOrderPerm(access, "order.submit");
  return getDb().$transaction(async (tx) => {
    const o = await loadOrder(tx, access.storeId, orderId);
    if (o.version !== expectedVersion) throw new AppError("VERSION_CONFLICT", "The order was changed. Reload and try again.");
    await transition(tx, o, "submit", { source: "APP", actorId: access.userId, requestId: ctx.requestId });
    return getOrder(access, o.id, tx);
  });
}

/**
 * Owner approval. The body must name the exact revision and content hash the owner read. Approval re-checks the
 * quote (still confirmed and unexpired), the duplicate rule (another order may have taken the product meanwhile),
 * and the supplier. Two approvals for the same product run one after the other (store advisory lock).
 */
export async function approveOrder(access: StoreAccess, orderId: string, body: { revision: number; approvedHash: string }, ctx: Ctx = {}) {
  requireOrderPerm(access, "order.approve");
  return withStoreLock(access.storeId, async (tx) => {
    const o = await loadOrder(tx, access.storeId, orderId);
    if (o.status !== "PENDING_APPROVAL") throw new AppError("INVALID_TRANSITION", "Only an order waiting for approval can be approved", { status: o.status });
    const quote = await tx.quote.findUniqueOrThrow({ where: { id: o.quoteId }, include: { lines: true } });
    const supplier = await tx.supplier.findUniqueOrThrow({ where: { id: o.supplierId }, select: { status: true, name: true } });
    if (supplier.status !== "ACTIVE") throw new AppError("VALIDATION_FAILED", "The supplier is inactive", { supplierName: supplier.name });
    assertQuoteUsable(quote);
    if (quote.currency !== o.currency) throw new AppError("QUOTE_SUPERSEDED", "The currency of this order no longer matches the quote");
    // every line must still match the quote it was priced from
    for (const l of o.lines) {
      const ql = quote.lines.find((x) => x.productId === l.productId);
      if (!ql || ql.unitPriceMinor !== l.unitPriceMinor) throw new AppError("QUOTE_SUPERSEDED", "The price on this order no longer matches the quote");
    }
    const content = contentOf(o);
    const hash = contentHash(content);
    if (body.revision !== o.revision || body.approvedHash !== hash) {
      throw new AppError("APPROVAL_STALE", "The order changed after you read it. Review the current version and approve again.", { currentRevision: o.revision });
    }
    await assertNoDuplicateOpen(tx, access.storeId, o.lines.map((l) => l.productId), o.id);
    await assertWithinBudget(tx, access, o);
    const now = new Date();
    await tx.approval.create({
      data: { storeId: access.storeId, orderId: o.id, revision: o.revision, approvedHash: hash, decision: "APPROVED", actorId: access.userId, at: now },
    });
    await transition(tx, o, "approve", {
      source: "APP",
      actorId: access.userId,
      requestId: ctx.requestId,
      data: { approvedHash: hash, approvedBy: access.userId, approvedAt: now },
    });
    return getOrder(access, o.id, tx);
  });
}

export async function rejectOrder(access: StoreAccess, orderId: string, reason: string, ctx: Ctx = {}) {
  requireOrderPerm(access, "order.reject");
  const why = reason.trim().slice(0, 300);
  if (why.length < 3) throw new AppError("VALIDATION_FAILED", "Give a reason", [{ path: "reason", message: "Required" }]);
  return getDb().$transaction(async (tx) => {
    const o = await loadOrder(tx, access.storeId, orderId);
    await tx.approval.create({ data: { storeId: access.storeId, orderId: o.id, revision: o.revision, approvedHash: contentHash(contentOf(o)), decision: "REJECTED", actorId: access.userId, reason: why } });
    await transition(tx, o, "reject", { source: "APP", actorId: access.userId, note: why, requestId: ctx.requestId, data: { canceledReason: why } });
    return getOrder(access, o.id, tx);
  });
}

/**
 * Takes an order back to a draft so it can be changed, for example after the supplier asked for another quantity or
 * date. The approval and every open supplier link end with it; the changed order needs a new approval.
 */
export async function reviseOrder(access: StoreAccess, orderId: string, reason: string, expectedVersion: number, ctx: Ctx = {}) {
  requireOrderPerm(access, "order.create");
  requireOrderPerm(access, "order.cancel");
  const why = reason.trim().slice(0, 300);
  if (why.length < 3) throw new AppError("VALIDATION_FAILED", "Give a reason", [{ path: "reason", message: "Required" }]);
  return withStoreLock(access.storeId, async (tx) => {
    const o = await loadOrder(tx, access.storeId, orderId);
    if (o.version !== expectedVersion) throw new AppError("VERSION_CONFLICT", "The order was changed. Reload and try again.");
    await assertNoLiveEscrow(tx, access.storeId, o.id);
    await tx.supplierLink.updateMany({ where: { orderId: o.id, storeId: access.storeId, revokedAt: null, usedAt: null }, data: { revokedAt: new Date() } });
    await transition(tx, o, "revise", { source: "APP", actorId: access.userId, note: why, requestId: ctx.requestId, data: { approvedHash: null, approvedBy: null, approvedAt: null, revision: { increment: 1 } } });
    return getOrder(access, o.id, tx);
  });
}

export async function cancelOrder(access: StoreAccess, orderId: string, reason: string, expectedVersion: number, ctx: Ctx = {}) {
  requireOrderPerm(access, "order.cancel");
  const why = reason.trim().slice(0, 300);
  if (why.length < 3) throw new AppError("VALIDATION_FAILED", "Give a reason", [{ path: "reason", message: "Required" }]);
  return withStoreLock(access.storeId, async (tx) => {
    const o = await loadOrder(tx, access.storeId, orderId);
    if (o.version !== expectedVersion) throw new AppError("VERSION_CONFLICT", "The order was changed. Reload and try again.");
    // any receipt (even one with only damaged or wrong units) means the delivery happened: close instead of cancelling
    const receipts = await tx.receipt.count({ where: { storeId: access.storeId, orderId: o.id } });
    if (receipts > 0 || o.lines.some((l) => l.qtyReceived > 0)) {
      throw new AppError("CANCEL_HAS_RECEIPTS", "Goods were already received on this order. Close it instead of cancelling.");
    }
    await assertNoLiveEscrow(tx, access.storeId, o.id);
    await transition(tx, o, "cancel", {
      source: "APP",
      actorId: access.userId,
      note: why,
      requestId: ctx.requestId,
      data: { canceledReason: why },
    });
    // an open remainder of a canceled order is no longer expected
    for (const l of o.lines) {
      await tx.purchaseOrderLine.update({ where: { id: l.id }, data: { qtyShort: l.qtyOrdered - l.qtyReceived } });
    }
    return getOrder(access, o.id, tx);
  });
}

export async function dispatchOrder(access: StoreAccess, orderId: string, ctx: Ctx = {}) {
  requireOrderPerm(access, "order.receive");
  return getDb().$transaction(async (tx) => {
    const o = await loadOrder(tx, access.storeId, orderId);
    await transition(tx, o, "dispatch", { source: "APP", actorId: access.userId, requestId: ctx.requestId });
    return getOrder(access, o.id, tx);
  });
}

/**
 * Owner puts a partially received order under review (spec 6.2: PARTIALLY_RECEIVED -> NEEDS_REVIEW). Receiving is
 * blocked until the owner resumes or closes it; the reason is kept in the order events.
 */
export async function flagOrderForReview(access: StoreAccess, orderId: string, reason: string, expectedVersion: number, ctx: Ctx = {}) {
  requireOrderPerm(access, "order.cancel"); // a review decision is owner/manager work, like close
  const why = reason.trim().slice(0, 300);
  if (why.length < 3) throw new AppError("VALIDATION_FAILED", "Give a reason", [{ path: "reason", message: "Required" }]);
  return getDb().$transaction(async (tx) => {
    const o = await loadOrder(tx, access.storeId, orderId);
    if (o.version !== expectedVersion) throw new AppError("VERSION_CONFLICT", "The order was changed. Reload and try again.");
    await transition(tx, o, "flag_review", { source: "APP", actorId: access.userId, note: why, requestId: ctx.requestId });
    return getOrder(access, o.id, tx);
  });
}

/** Owner resumes receiving on an order that was under review. */
export async function resumeOrderReview(access: StoreAccess, orderId: string, expectedVersion: number, ctx: Ctx = {}) {
  requireOrderPerm(access, "order.cancel"); // a review decision is owner/manager work, like close
  return getDb().$transaction(async (tx) => {
    const o = await loadOrder(tx, access.storeId, orderId);
    if (o.version !== expectedVersion) throw new AppError("VERSION_CONFLICT", "The order was changed. Reload and try again.");
    await transition(tx, o, "resume_review", { source: "APP", actorId: access.userId, requestId: ctx.requestId });
    return getOrder(access, o.id, tx);
  });
}

/**
 * Owner closes an order: an unreceived remainder is recorded as short (it no longer counts as incoming).
 * Refused while money is still open: nothing paid and no valid credit terms, or a payment that needs review (spec 6.2).
 */
export async function closeOrder(access: StoreAccess, orderId: string, note: string | null, ctx: Ctx = {}) {
  requireOrderPerm(access, "order.cancel");
  return withStoreLock(access.storeId, async (tx) => {
    const o = await loadOrder(tx, access.storeId, orderId);
    // RECEIVED is only reached with every line delivered; PARTIALLY_RECEIVED may be closed short (remainder recorded)
    await transition(tx, o, "close", {
      source: "APP",
      actorId: access.userId,
      note: note?.trim().slice(0, 300) || null,
      requestId: ctx.requestId,
      data: { closedAt: new Date() },
    });
    await assertSettledForClose(tx, access, o);
    for (const l of o.lines) {
      const remaining = l.qtyOrdered - l.qtyReceived - l.qtyShort;
      if (remaining > 0) await tx.purchaseOrderLine.update({ where: { id: l.id }, data: { qtyShort: l.qtyShort + remaining } });
    }
    return getOrder(access, o.id, tx);
  });
}

/** The content the owner approves, rebuilt from the stored order. */
export function contentOf(o: {
  number: string;
  supplierId: string;
  quoteId: string;
  revision: number;
  currency: string;
  subtotalMinor: bigint;
  shippingFeeMinor: bigint;
  totalMinor: bigint;
  expectedDeliveryDate: Date;
  deliveryDeadline: Date;
  lines: { productId: string; qtyOrdered: number; unitPriceMinor: bigint; moqUnits: number; leadDays: number }[];
}): OrderContent {
  return {
    number: o.number,
    supplierId: o.supplierId,
    quoteId: o.quoteId,
    revision: o.revision,
    currency: o.currency,
    lines: o.lines.map((l) => ({ productId: l.productId, qtyOrdered: l.qtyOrdered, unitPriceMinor: l.unitPriceMinor, moqUnits: l.moqUnits, leadDays: l.leadDays })),
    subtotalMinor: o.subtotalMinor,
    shippingFeeMinor: o.shippingFeeMinor,
    totalMinor: o.totalMinor,
    expectedDeliveryDate: o.expectedDeliveryDate.toISOString().slice(0, 10),
    deliveryDeadline: o.deliveryDeadline.toISOString(),
  };
}

/* ---------------- reads ---------------- */

export function openQty(l: { qtyOrdered: number; qtyReceived: number; qtyShort: number }) {
  return Math.max(0, l.qtyOrdered - l.qtyReceived - l.qtyShort);
}

/** Actions the UI may offer for this status and role. The server still checks every action. */
export function availableActions(status: OrderStatus, access: StoreAccess, hasReceipts: boolean) {
  const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(access, p);
  return {
    edit: isEditable(status) && can("order.create"),
    submit: status === "DRAFT" && can("order.submit"),
    approve: status === "PENDING_APPROVAL" && can("order.approve"),
    reject: status === "PENDING_APPROVAL" && can("order.reject"),
    cancel: ["DRAFT", "PENDING_APPROVAL", "APPROVED", "SUPPLIER_CONFIRMED"].includes(status) && can("order.cancel") && !hasReceipts,
    revise: ["PENDING_APPROVAL", "APPROVED"].includes(status) && can("order.create") && can("order.cancel"),
    createSupplierLink: status === "APPROVED" && can("order.supplierLink"),
    recordSupplierAnswer: status === "APPROVED" && can("order.supplierConfirm"),
    dispatch: status === "SUPPLIER_CONFIRMED" && can("order.receive"),
    receive: ["SUPPLIER_CONFIRMED", "AWAITING_DELIVERY", "PARTIALLY_RECEIVED"].includes(status) && can("order.receive"),
    review: status === "PARTIALLY_RECEIVED" && can("order.cancel"),
    resumeReview: status === "NEEDS_REVIEW" && can("order.cancel"),
    close: ["RECEIVED", "NEEDS_REVIEW"].includes(status) && can("order.cancel"),
    openDispute: ["SUPPLIER_CONFIRMED", "AWAITING_DELIVERY", "PARTIALLY_RECEIVED", "RECEIVED", "CLOSED"].includes(status) && can("order.receive"),
  };
}

export async function getOrder(access: StoreAccess, orderId: string, tx?: Tx) {
  const db = tx ?? getDb();
  if (!isUuid(orderId)) throw new AppError("NOT_FOUND", "Order not found");
  const o = await db.purchaseOrder.findFirst({
    where: { id: orderId, storeId: access.storeId },
    include: {
      supplier: { select: { id: true, name: true, phone: true, zalo: true, email: true, preferredChannel: true, country: true, currency: true, language: true, incoterm: true } },
      lines: { include: { product: { select: { name: true, sku: true, baseUnit: true } } }, orderBy: { id: "asc" } },
      events: { orderBy: { at: "asc" }, take: 200 },
      approvals: { orderBy: { at: "asc" } },
      confirmations: { orderBy: { at: "asc" } },
      changeRequests: { orderBy: { at: "asc" } },
      links: { orderBy: { createdAt: "desc" }, take: 10 },
      receipts: { orderBy: { receivedAt: "asc" }, include: { lines: { include: { orderLine: { select: { productId: true } } } } } },
      disputes: { orderBy: { openedAt: "desc" }, include: { links: LIVE_RESOLVER_LINK } },
      proofs: { orderBy: { at: "asc" } },
      payments: { orderBy: { seq: "asc" } },
      escrowOrders: { select: { id: true } },
      store: { select: { mode: true, timezone: true } },
    },
  });
  if (!o) throw new AppError("NOT_FOUND", "Order not found");
  const payment = paymentOf(o, o.payments, o.store, access);
  const showEntries = payment !== null && seesPayments(access);
  const people = showEntries && o.payments.length > 0 ? await db.user.findMany({ where: { id: { in: o.payments.map((p) => p.actorId) } }, select: { id: true, name: true, email: true } }) : [];
  const now = Date.now();
  const status = o.status as OrderStatus;
  return {
    id: o.id,
    number: o.number,
    status,
    revision: o.revision,
    version: o.version,
    currency: o.currency,
    ...amountOut("subtotal", o.subtotalMinor),
    ...amountOut("shippingFee", o.shippingFeeMinor),
    ...amountOut("total", o.totalMinor),
    settlement: settlementOf(o),
    expectedDeliveryDate: o.expectedDeliveryDate.toISOString().slice(0, 10),
    deliveryDeadline: o.deliveryDeadline.toISOString(),
    deliveryOverdue: isInbound(status) && o.receipts.length === 0 && o.deliveryDeadline.getTime() < now,
    note: o.note,
    canceledReason: o.canceledReason,
    approvedHash: o.approvedHash,
    approvedAt: o.approvedAt?.toISOString() ?? null,
    supplierConfirmedAt: o.supplierConfirmedAt?.toISOString() ?? null,
    supplierConfirmSource: o.supplierConfirmSource,
    disputed: o.disputed,
    closedAt: o.closedAt?.toISOString() ?? null,
    quoteId: o.quoteId,
    sourceRunId: o.sourceRunId,
    createdAt: o.createdAt.toISOString(),
    supplier: { id: o.supplier.id, name: o.supplier.name, phone: o.supplier.phone, zalo: o.supplier.zalo, email: o.supplier.email, preferredChannel: o.supplier.preferredChannel, country: o.supplier.country, incoterm: o.supplier.incoterm },
    lines: o.lines.map((l) => ({
      id: l.id,
      productId: l.productId,
      productName: l.product.name,
      sku: l.product.sku,
      baseUnit: l.product.baseUnit,
      qtyOrdered: l.qtyOrdered,
      qtyReceived: l.qtyReceived,
      qtyShort: l.qtyShort,
      qtyOpen: openQty(l),
      ...amountOut("unitPrice", l.unitPriceMinor),
      moqUnits: l.moqUnits,
      leadDays: l.leadDays,
      ...amountOut("lineTotal", l.lineTotalMinor),
    })),
    events: o.events.map((e) => ({ id: e.id, fromStatus: e.fromStatus, toStatus: e.toStatus, action: e.action, source: e.source, actorId: e.actorId, note: e.note, at: e.at.toISOString() })),
    approvals: o.approvals.map((a) => ({ id: a.id, revision: a.revision, decision: a.decision, actorId: a.actorId, reason: a.reason, at: a.at.toISOString() })),
    // final answers and wishes for a change, in the order they came
    confirmations: [
      ...o.confirmations.map((c) => ({ id: c.id, revision: c.revision, decision: c.decision, source: c.source as string, actorId: c.actorId, note: c.note, proposal: null as ChangeProposal | null, at: c.at.toISOString() })),
      ...o.changeRequests.map((c) => ({ id: c.id, revision: c.revision, decision: "CHANGE_REQUESTED", source: "SUPPLIER_LINK", actorId: null, note: c.note, proposal: c.proposal as ChangeProposal, at: c.at.toISOString() })),
    ].sort((a, b) => a.at.localeCompare(b.at)),
    links: o.links.map((l) => ({
      id: l.id,
      revision: l.revision,
      expiresAt: l.expiresAt.toISOString(),
      revokedAt: l.revokedAt?.toISOString() ?? null,
      usedAt: l.usedAt?.toISOString() ?? null,
      createdAt: l.createdAt.toISOString(),
      active: !l.revokedAt && !l.usedAt && l.expiresAt.getTime() > now && l.revision === o.revision,
      /** it may still open the order: waiting for an answer, or answered and used to follow it */
      revocable: !l.revokedAt && l.revision === o.revision && (l.usedAt !== null || l.expiresAt.getTime() > now),
    })),
    receipts: o.receipts.map((r) => ({
      id: r.id,
      deliveryRef: r.deliveryRef,
      deliveredAt: r.deliveredAt?.toISOString() ?? null,
      receivedAt: r.receivedAt.toISOString(),
      note: r.note,
      lines: r.lines.map((rl) => ({ id: rl.id, orderLineId: rl.orderLineId, productId: rl.productId, qtyGood: rl.qtyGood, qtyDamaged: rl.qtyDamaged, qtyWrong: rl.qtyWrong, note: rl.note })),
    })),
    disputes: o.disputes.map((d) => ({
      id: d.id,
      status: d.status,
      reason: d.reason,
      description: d.description,
      openedAt: d.openedAt.toISOString(),
      resolvedAt: d.resolvedAt?.toISOString() ?? null,
      resolutionNote: d.resolutionNote,
      /** evidence frozen when the case opened: the manifest hash and how many proofs it covers */
      evidenceHash: d.evidenceHash,
      evidenceCount: d.evidenceCount,
      evidenceSnapshotAt: d.evidenceSnapshotAt?.toISOString() ?? null,
      resolverLink: liveResolverLink(access, d),
    })),
    proofs: o.proofs.map((p) => ({
      id: p.id,
      kind: p.kind,
      documentId: p.documentId,
      documentSha256: p.documentSha256,
      proofHash: p.proofHash,
      trackingNumber: p.trackingNumber,
      note: p.note,
      recordedBy: p.recordedBy,
      at: p.at.toISOString(),
    })),
    /** the vault side of an Arc Testnet store: read from the chain; null elsewhere */
    escrow: await escrowOf(access, o.id, tx),
    /** recorded by hand, never verified with a bank; null in an Arc Testnet demo store */
    payment,
    paymentEntries: showEntries ? paymentEntriesOut(o.payments, new Map(people.map((u) => [u.id, u.name ?? u.email ?? ""]))) : [],
    actions: availableActions(status, access, o.receipts.length > 0),
    /** in an Arc Testnet store the supplier also confirms and ships on the chain, through a link that only shows the order */
    canLinkForEscrow: o.escrowOrders.length > 0 && hasPermission(access, "order.supplierLink"),
    canRevokeLink: hasPermission(access, "order.supplierLink") && o.links.some((l) => l.usedAt !== null && !l.revokedAt && l.revision === o.revision),
    isOpen: isOpen(status),
    // the owner approves exactly this content: the server sends the hash, the approve call must echo it
    contentHash: contentHash(contentOf(o)),
  };
}

export async function listOrders(access: StoreAccess, opts: { status?: string; supplierId?: string; limit?: number } = {}) {
  const rows = await getDb().purchaseOrder.findMany({
    where: {
      storeId: access.storeId,
      ...(opts.status ? { status: opts.status as OrderStatus } : {}),
      ...(opts.supplierId && isUuid(opts.supplierId) ? { supplierId: opts.supplierId } : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: Math.min(Math.max(opts.limit ?? 50, 1), 100),
    include: {
      supplier: { select: { name: true } },
      lines: { select: { qtyOrdered: true, qtyReceived: true, qtyShort: true, unitPriceMinor: true } },
      payments: true,
      store: { select: { mode: true, timezone: true } },
    },
  });
  return rows.map((o) => ({
    id: o.id,
    number: o.number,
    status: o.status,
    supplierId: o.supplierId,
    supplierName: o.supplier.name,
    currency: o.currency,
    ...amountOut("total", o.totalMinor),
    expectedDeliveryDate: o.expectedDeliveryDate.toISOString().slice(0, 10),
    disputed: o.disputed,
    payment: paymentOf(o, o.payments, o.store, access),
    createdAt: o.createdAt.toISOString(),
  }));
}

/* ---------------- from a forecast recommendation (B3) ---------------- */

/**
 * Drafts a purchase order from the latest finished forecast run: products the run recommends ordering that the
 * chosen supplier prices on a confirmed quote. Quantity is the run's recommended quantity, raised to the MOQ.
 * Anything not included is returned with a reason. Creates a DRAFT only; nothing is sent or approved.
 */
export async function createOrderFromForecast(access: StoreAccess, input: { supplierId: string; quoteId: string }, ctx: Ctx = {}) {
  requireOrderPerm(access, "order.create");
  return withStoreLock(access.storeId, async (tx) => {
    const run = await tx.forecastRun.findFirst({ where: { storeId: access.storeId, status: "DONE" }, orderBy: { completedAt: "desc" } });
    if (!run) throw new AppError("NOT_FOUND", "No finished forecast run yet. Run a forecast first.");
    const store = await tx.store.findUniqueOrThrow({ where: { id: access.storeId }, select: { dataRevision: true, timezone: true } });
    const quote = await tx.quote.findFirst({ where: { id: input.quoteId, storeId: access.storeId }, include: { lines: true } });
    if (!quote) throw new AppError("NOT_FOUND", "Quote not found");
    if (quote.supplierId !== input.supplierId) throw new AppError("VALIDATION_FAILED", "The quote belongs to another supplier", [{ path: "quoteId", message: "Other supplier" }]);
    assertQuoteUsable(quote);
    const results = await tx.forecastResult.findMany({
      where: { runId: run.id, storeId: access.storeId, productId: { in: quote.lines.map((l) => l.productId) } },
      select: { productId: true, replenishment: true },
    });
    const picked: OrderLineRequest[] = [];
    const skipped: { productId: string; reason: string }[] = [];
    const byProduct = new Map(results.map((r) => [r.productId, r.replenishment as unknown as { orderRecommended: boolean; reorderQty: number }]));
    for (const l of quote.lines) {
      const rep = byProduct.get(l.productId);
      if (!rep || !rep.orderRecommended || rep.reorderQty <= 0) {
        continue;
      }
      picked.push({ productId: l.productId, qtyOrdered: Math.max(rep.reorderQty, l.moqUnits) });
    }
    for (const r of results) {
      const rep = r.replenishment as unknown as { orderRecommended: boolean };
      if (!rep.orderRecommended) skipped.push({ productId: r.productId, reason: "NOT_RECOMMENDED" });
    }
    for (const l of quote.lines) {
      if (!byProduct.has(l.productId)) skipped.push({ productId: l.productId, reason: "NO_FORECAST_RESULT" });
    }
    if (picked.length === 0) throw new AppError("VALIDATION_FAILED", "No recommended product is priced on this quote", { skipped });
    const id = await insertOrder(tx, access, { supplierId: input.supplierId, quoteId: input.quoteId, lines: picked, sourceRunId: run.id }, ctx);
    const order = await getOrder(access, id, tx);
    return { order, skipped, runStale: store.dataRevision !== run.inputRevision };
  });
}

