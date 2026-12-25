import { AppError } from "@stockai/shared";
import { isUniqueViolation } from "@stockai/db";
import { getDb } from "../db";
import { hasPermission, isUuid, type StoreAccess } from "../permissions/access";
import { storeI18n } from "../text";
import { recordAudit } from "./audit";
import { orderLineCost, recordCosts, type CostedMovement } from "./costs";
import { applyMovement } from "./inventory";
import { lockStoreRow, withStoreLock } from "./procurement-common";
import { sharesProduct, supplierCompatible } from "../procurement/invoice-match";
import { loadOrder, openQty, transition, getOrder } from "./orders";
import { qtyFromInput } from "../procurement/money";
import { nextStatus, type OrderStatus } from "../procurement/state";

/**
 * Goods receipt (spec B6, 3.1). Only good units received physically increase stock, through the ledger, in the
 * same transaction. Damaged and wrong units are recorded and not stocked. The delivery note number is unique per
 * order, so the same physical delivery cannot be entered twice under two request keys.
 */

export type ReceiptLineInput = {
  orderLineId: string;
  qtyGood: unknown;
  qtyDamaged?: unknown;
  qtyWrong?: unknown;
  /** delivered beyond the order: recorded, never stocked */
  qtyExcess?: unknown;
  note?: string | null;
};
export type ReceiptInput = {
  deliveryRef: string;
  deliveredAt?: string | null;
  note?: string | null;
  lines: ReceiptLineInput[];
  /**
   * The reviewer confirms that a confirmed invoice (M1 path) already added stock for these goods. The receipt then
   * records the delivery but adds no stock for the products that invoice covers. One invoice backs one receipt.
   */
  goodsAlreadyStockedByInvoice?: boolean;
};

/**
 * Receipt rules (ADR-003), checked against cumulative totals, not only this delivery:
 * - good units: sum over all receipts of a line may not exceed ordered − short. Over-delivery of good units is
 *   refused; the extra units must be entered as qtyExcess (recorded, not stocked).
 * - damaged + wrong units: sum over all receipts may not exceed ordered (they are rejected units, not stock).
 * - excess units: sum over all receipts may not exceed ordered (sanity bound against typing errors).
 * Stock moves only for qtyGood, through the ledger, once per receipt line (source = receipt id + line index).
 */
export async function receiveGoods(access: StoreAccess, orderId: string, input: ReceiptInput, requestId?: string) {
  if (!hasPermission(access, "order.receive")) throw new AppError("FORBIDDEN", "You do not have permission for this action");
  if (!isUuid(orderId)) throw new AppError("NOT_FOUND", "Order not found");
  const deliveryRef = (input.deliveryRef ?? "").trim().slice(0, 60);
  if (deliveryRef.length < 2) throw new AppError("VALIDATION_FAILED", "Enter the delivery note number", [{ path: "deliveryRef", message: "Required" }]);
  if (!Array.isArray(input.lines) || input.lines.length === 0) throw new AppError("VALIDATION_FAILED", "Enter the received quantities", [{ path: "lines", message: "Required" }]);
  const deliveredAt = input.deliveredAt ? new Date(input.deliveredAt) : null;
  if (deliveredAt && Number.isNaN(deliveredAt.getTime())) throw new AppError("VALIDATION_FAILED", "Delivery time is invalid", [{ path: "deliveredAt", message: "Invalid" }]);
  const parsed = input.lines.map((l, i) => {
    if (!isUuid(l.orderLineId)) throw new AppError("VALIDATION_FAILED", "Unknown order line", [{ path: `lines.${i}.orderLineId`, message: "Unknown line" }]);
    return {
      orderLineId: l.orderLineId,
      qtyGood: l.qtyGood === undefined ? 0 : qtyFromInput(l.qtyGood, `lines.${i}.qtyGood`, false),
      qtyDamaged: l.qtyDamaged === undefined ? 0 : qtyFromInput(l.qtyDamaged, `lines.${i}.qtyDamaged`, false),
      qtyWrong: l.qtyWrong === undefined ? 0 : qtyFromInput(l.qtyWrong, `lines.${i}.qtyWrong`, false),
      qtyExcess: l.qtyExcess === undefined ? 0 : qtyFromInput(l.qtyExcess, `lines.${i}.qtyExcess`, false),
      note: typeof l.note === "string" ? l.note.trim().slice(0, 300) || null : null,
    };
  });
  if (new Set(parsed.map((p) => p.orderLineId)).size !== parsed.length) throw new AppError("VALIDATION_FAILED", "A line appears twice", [{ path: "lines", message: "Duplicate line" }]);
  const countedParsed = parsed.filter((p) => p.qtyGood + p.qtyDamaged + p.qtyWrong + p.qtyExcess > 0);
  if (countedParsed.length === 0) throw new AppError("VALIDATION_FAILED", "Enter at least one received quantity", [{ path: "lines", message: "Empty receipt" }]);

  let outcome: { receiptId: string; complete: boolean };
  try {
    outcome = await withStoreLock(access.storeId, async (tx) => {
      await lockStoreRow(tx, access.storeId);
      // row lock on the order: a second receipt for the same order waits here, not in the pool
      await tx.$executeRaw`SELECT id FROM purchase_orders WHERE id = ${orderId}::uuid AND store_id = ${access.storeId}::uuid FOR UPDATE`;
      const { t } = await storeI18n(access.storeId, tx);
      const o = await loadOrder(tx, access.storeId, orderId);
      const dup = await tx.receipt.findFirst({ where: { orderId: o.id, deliveryRef } });
      if (dup) throw new AppError("DUPLICATE_RECEIPT", "This delivery note was already received on this order", { receiptId: dup.id });
      nextStatus(o.status as OrderStatus, "receive_partial"); // state must allow receiving (NEEDS_REVIEW blocks it)

      const byId = new Map(o.lines.map((l) => [l.id, l]));
      // an invoice confirmed after this order was created, from the same supplier, for the same products, already
      // added its stock through the M1 path: this receipt must not add it again
      const orderSupplier = await tx.supplier.findUniqueOrThrow({ where: { id: o.supplierId }, select: { name: true } });
      const orderProducts = [...byId.values()].map((l) => l.productId);
      const drafts = await tx.extractionDraft.findMany({
        where: { storeId: access.storeId, status: "CONFIRMED", purchaseOrderId: null, reviewedAt: { gte: o.createdAt } },
        select: { documentId: true, validatedJson: true },
      });
      // invoices that already back a receipt are never matched again: a later delivery is a new receipt
      const usedRows = await tx.receipt.findMany({
        where: { storeId: access.storeId, invoiceDocumentId: { in: drafts.map((d) => d.documentId) } },
        select: { invoiceDocumentId: true },
      });
      const used = new Set(usedRows.map((r) => r.invoiceDocumentId));
      const invoiceHits = drafts
        .filter((d) => !used.has(d.documentId))
        .map((d) => {
          const v = d.validatedJson as unknown as { supplierName?: string | null; lines?: { productId?: string | null; include?: boolean; qty?: number; unitsPerUnit?: number }[] };
          const units = new Map<string, number>();
          for (const x of v.lines ?? []) {
            if (!x.include || !x.productId) continue;
            units.set(x.productId, (units.get(x.productId) ?? 0) + (x.qty ?? 0) * (x.unitsPerUnit ?? 1));
          }
          return { documentId: d.documentId, supplierName: v.supplierName ?? null, units };
        })
        .filter((h) => supplierCompatible(orderSupplier.name, h.supplierName) && sharesProduct(h.units.keys(), orderProducts));
      let invoiceDocumentId: string | null = null;
      const invoiceCovered = new Set<string>();
      if (invoiceHits.length > 0) {
        if (input.goodsAlreadyStockedByInvoice !== true) {
          throw new AppError("INVOICE_ALREADY_IN_STOCK", "A confirmed invoice for these goods already added stock. Confirm the receipt as already stocked by that invoice, so the goods are not counted twice.", {
            documentIds: invoiceHits.map((h) => h.documentId),
          });
        }
        const hit = invoiceHits[0]!;
        // the stock the invoice added must equal what this receipt says arrived, product by product (shared products)
        const goodByProduct = new Map<string, number>();
        for (const p of parsed) {
          const pid = byId.get(p.orderLineId)?.productId;
          if (pid) goodByProduct.set(pid, (goodByProduct.get(pid) ?? 0) + p.qtyGood);
        }
        for (const [pid, units] of hit.units) {
          if (!orderProducts.includes(pid)) continue;
          const good = goodByProduct.get(pid) ?? 0;
          if (good !== units) {
            throw new AppError("VALIDATION_FAILED", "The good units must equal the invoice quantity for this product", {
              productId: pid,
              invoiceUnits: units,
              receivedGood: good,
            });
          }
          invoiceCovered.add(pid);
        }
        invoiceDocumentId = hit.documentId;
      } else if (input.goodsAlreadyStockedByInvoice === true) {
        throw new AppError("VALIDATION_FAILED", "No unused confirmed invoice matches these goods", [{ path: "goodsAlreadyStockedByInvoice", message: "No matching invoice" }]);
      }
      for (const p of parsed) if (!byId.has(p.orderLineId)) {
        throw new AppError("VALIDATION_FAILED", "This line does not belong to the order", { orderLineId: p.orderLineId });
      }
      // cumulative totals from earlier receipts of these lines
      const past = await tx.receiptLine.groupBy({
        by: ["orderLineId"],
        where: { storeId: access.storeId, orderLineId: { in: [...byId.keys()] } },
        _sum: { qtyDamaged: true, qtyWrong: true, qtyExcess: true },
      });
      const pastBy = new Map(past.map((r) => [r.orderLineId, { dw: (r._sum.qtyDamaged ?? 0) + (r._sum.qtyWrong ?? 0), excess: r._sum.qtyExcess ?? 0 }]));
      for (const p of parsed) {
        const line = byId.get(p.orderLineId)!;
        const prev = pastBy.get(line.id) ?? { dw: 0, excess: 0 };
        const openGood = Math.max(0, line.qtyOrdered - line.qtyShort - line.qtyReceived);
        if (p.qtyGood > openGood) {
          throw new AppError("RECEIPT_EXCEEDS_OPEN", "More good units were entered than are still due. Enter the extra units as excess.", {
            orderLineId: line.id, productId: line.productId, open: openGood, entered: p.qtyGood, field: "qtyGood",
          });
        }
        if (prev.dw + p.qtyDamaged + p.qtyWrong > line.qtyOrdered) {
          throw new AppError("RECEIPT_EXCEEDS_OPEN", "Damaged and wrong units together exceed the ordered quantity", {
            orderLineId: line.id, productId: line.productId, ordered: line.qtyOrdered, alreadyRecorded: prev.dw, field: "qtyDamaged",
          });
        }
        if (prev.excess + p.qtyExcess > line.qtyOrdered) {
          throw new AppError("RECEIPT_EXCEEDS_OPEN", "Excess units exceed the ordered quantity; check the entry", {
            orderLineId: line.id, productId: line.productId, alreadyRecorded: prev.excess, field: "qtyExcess",
          });
        }
      }

      const receipt = await tx.receipt.create({
        data: { storeId: access.storeId, orderId: o.id, deliveryRef, deliveredAt, receivedBy: access.userId, note: input.note?.trim().slice(0, 500) || null, invoiceDocumentId },
      });
      const stocked: CostedMovement[] = [];
      for (const p of countedParsed) {
        const line = byId.get(p.orderLineId)!;
        const idx = parsed.indexOf(p);
        await tx.receiptLine.create({
          data: {
            storeId: access.storeId,
            receiptId: receipt.id,
            orderLineId: line.id,
            productId: line.productId,
            qtyGood: p.qtyGood,
            qtyDamaged: p.qtyDamaged,
            qtyWrong: p.qtyWrong,
            qtyExcess: p.qtyExcess,
            note: p.note,
          },
        });
        if (p.qtyGood > 0 && !invoiceCovered.has(line.productId)) {
          // stock changes only here, through the ledger; the source tuple makes a replay impossible
          const movement = await applyMovement(tx, {
            storeId: access.storeId,
            productId: line.productId,
            type: "RECEIPT",
            delta: p.qtyGood,
            sourceType: "PURCHASE",
            sourceId: receipt.id,
            sourceLine: idx,
            actorId: access.userId,
            reason: t("reason.receipt", { number: o.number, ref: deliveryRef }),
          });
          stocked.push({ movement, cost: orderLineCost(o.currency, line.unitPriceMinor, p.qtyGood) });
        }
        if (p.qtyGood > 0) {
          await tx.purchaseOrderLine.update({ where: { id: line.id }, data: { qtyReceived: { increment: p.qtyGood } } });
        }
      }
      await recordCosts(tx, access.storeId, stocked);
      const after = await tx.purchaseOrderLine.findMany({ where: { orderId: o.id } });
      const complete = after.every((l) => l.qtyReceived + l.qtyShort >= l.qtyOrdered);
      await transition(tx, { id: o.id, storeId: o.storeId, status: o.status as OrderStatus, number: o.number }, complete ? "receive_full" : "receive_partial", {
        source: "APP",
        actorId: access.userId,
        note: deliveryRef,
        requestId,
      });
      await recordAudit(tx, {
        storeId: access.storeId,
        actorId: access.userId,
        action: "receipt.create",
        resource: "receipt",
        resourceId: receipt.id,
        after: {
          orderId: o.id,
          deliveryRef,
          invoiceDocumentId,
          lines: countedParsed.map((p) => ({ l: p.orderLineId, good: p.qtyGood, damaged: p.qtyDamaged, wrong: p.qtyWrong, excess: p.qtyExcess, stocked: p.qtyGood > 0 && !invoiceCovered.has(byId.get(p.orderLineId)!.productId) })),
        },
        requestId,
      });
      return { receiptId: receipt.id, complete };
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError("DUPLICATE_RECEIPT", "This delivery note was already received on this order");
    throw err;
  }
  // the read model is built after the lock is released: no read work inside the locked transaction
  const order = await getOrder(access, orderId);
  return { receiptId: outcome.receiptId, orderStatus: outcome.complete ? ("RECEIVED" as const) : ("PARTIALLY_RECEIVED" as const), order };
}

/* ---------------- incoming inventory (B5) ---------------- */

/**
 * Stock on its way, per product. Counts only orders the supplier has confirmed (reliable status). Orders that are
 * approved but not answered are listed separately and are not counted. Open quantity = ordered − received − short.
 */
export async function listIncoming(access: StoreAccess) {
  const db = getDb();
  const lines = await db.purchaseOrderLine.findMany({
    where: {
      storeId: access.storeId,
      order: { status: { in: ["SUPPLIER_CONFIRMED", "AWAITING_DELIVERY", "PARTIALLY_RECEIVED", "APPROVED", "PENDING_APPROVAL", "DRAFT"] } },
    },
    include: {
      order: { select: { id: true, number: true, status: true, expectedDeliveryDate: true, supplier: { select: { name: true } } } },
      product: { select: { name: true, sku: true, baseUnit: true } },
    },
  });
  const counted = new Map<string, { productId: string; productName: string; sku: string; baseUnit: string; open: number; orders: unknown[] }>();
  const unconfirmed: unknown[] = [];
  for (const l of lines) {
    const open = openQty(l);
    if (open <= 0) continue;
    const row = {
      orderId: l.order.id,
      orderNumber: l.order.number,
      supplierName: l.order.supplier.name,
      status: l.order.status,
      open,
      expectedDeliveryDate: l.order.expectedDeliveryDate.toISOString().slice(0, 10),
    };
    if (["SUPPLIER_CONFIRMED", "AWAITING_DELIVERY", "PARTIALLY_RECEIVED"].includes(l.order.status)) {
      const c = counted.get(l.productId) ?? { productId: l.productId, productName: l.product.name, sku: l.product.sku, baseUnit: l.product.baseUnit, open: 0, orders: [] };
      c.open += open;
      c.orders.push(row);
      counted.set(l.productId, c);
    } else {
      unconfirmed.push({ productId: l.productId, productName: l.product.name, ...row });
    }
  }
  return { counted: [...counted.values()].sort((a, b) => a.productName.localeCompare(b.productName, "vi")), unconfirmed };
}

