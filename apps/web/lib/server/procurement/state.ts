import { createHash } from "node:crypto";
import { AppError, LEGACY_CURRENCY } from "@stockai/shared";

/**
 * Purchase order state machine (spec §6.2, amended by ADR-001 where it differs). Every transition is checked
 * here on the server; the database does not decide business states. Money fields stay out of this module.
 */
export const ORDER_STATUSES = [
  "DRAFT",
  "PENDING_APPROVAL",
  "APPROVED",
  "SUPPLIER_CONFIRMED",
  "AWAITING_DELIVERY",
  "PARTIALLY_RECEIVED",
  "NEEDS_REVIEW",
  "RECEIVED",
  "CLOSED",
  "REJECTED",
  "CANCELED",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** statuses in which an order still has open quantities (not terminal) */
export const OPEN_ORDER_STATUSES: readonly OrderStatus[] = [
  "DRAFT",
  "PENDING_APPROVAL",
  "APPROVED",
  "SUPPLIER_CONFIRMED",
  "AWAITING_DELIVERY",
  "PARTIALLY_RECEIVED",
  "NEEDS_REVIEW",
];

/**
 * Inbound stock counts only when the supplier has confirmed the order (reliable status). An approved order the
 * supplier has not answered is not counted as incoming (spec B5). NEEDS_REVIEW keeps its open quantity inbound
 * until the owner closes it, which moves the remainder to qtyShort.
 */
export const INBOUND_STATUSES: readonly OrderStatus[] = [
  "SUPPLIER_CONFIRMED",
  "AWAITING_DELIVERY",
  "PARTIALLY_RECEIVED",
  "NEEDS_REVIEW",
];

export type OrderAction =
  | "submit"
  | "approve"
  | "reject"
  | "revise"
  | "cancel"
  | "supplier_confirm"
  | "supplier_reject"
  | "dispatch"
  | "receive_partial"
  | "receive_full"
  | "flag_review"
  | "resume_review"
  | "close";

/**
 * Transition table (ADR-003). Cancel is allowed only before any goods arrive (APPROVED/SUPPLIER_CONFIRMED and the
 * draft stages); once goods are dispatched or received the order is handled through NEEDS_REVIEW or a dispute.
 * supplier_reject keeps REJECTED: the supplier's decline is recorded as a supplier-sourced event.
 */
const TABLE: Record<OrderAction, { from: readonly OrderStatus[]; to: OrderStatus }> = {
  submit: { from: ["DRAFT"], to: "PENDING_APPROVAL" },
  approve: { from: ["PENDING_APPROVAL"], to: "APPROVED" },
  reject: { from: ["PENDING_APPROVAL"], to: "REJECTED" },
  // the approval ends with it: the changed order has to be approved again
  revise: { from: ["PENDING_APPROVAL", "APPROVED"], to: "DRAFT" },
  cancel: { from: ["DRAFT", "PENDING_APPROVAL", "APPROVED", "SUPPLIER_CONFIRMED"], to: "CANCELED" },
  supplier_confirm: { from: ["APPROVED"], to: "SUPPLIER_CONFIRMED" },
  supplier_reject: { from: ["APPROVED"], to: "REJECTED" },
  dispatch: { from: ["SUPPLIER_CONFIRMED"], to: "AWAITING_DELIVERY" },
  receive_partial: { from: ["SUPPLIER_CONFIRMED", "AWAITING_DELIVERY", "PARTIALLY_RECEIVED"], to: "PARTIALLY_RECEIVED" },
  receive_full: { from: ["SUPPLIER_CONFIRMED", "AWAITING_DELIVERY", "PARTIALLY_RECEIVED"], to: "RECEIVED" },
  flag_review: { from: ["PARTIALLY_RECEIVED"], to: "NEEDS_REVIEW" },
  resume_review: { from: ["NEEDS_REVIEW"], to: "PARTIALLY_RECEIVED" },
  close: { from: ["RECEIVED", "NEEDS_REVIEW"], to: "CLOSED" },
};

/** Returns the next status, or throws INVALID_TRANSITION. */
export function nextStatus(from: OrderStatus, action: OrderAction): OrderStatus {
  const row = TABLE[action];
  if (!row.from.includes(from)) {
    throw new AppError("INVALID_TRANSITION", `This action is not allowed for an order in status ${from}`, { from, action });
  }
  return row.to;
}

export function isEditable(status: OrderStatus): boolean {
  return status === "DRAFT";
}

export function isOpen(status: OrderStatus): boolean {
  return OPEN_ORDER_STATUSES.includes(status);
}

export function isInbound(status: OrderStatus): boolean {
  return INBOUND_STATUSES.includes(status);
}

export type OrderLineContent = {
  productId: string;
  qtyOrdered: number;
  unitPriceMinor: bigint;
  moqUnits: number;
  leadDays: number;
};

export type OrderContent = {
  number: string;
  supplierId: string;
  quoteId: string;
  revision: number;
  lines: OrderLineContent[];
  currency: string;
  subtotalMinor: bigint;
  shippingFeeMinor: bigint;
  totalMinor: bigint;
  expectedDeliveryDate: string;
  deliveryDeadline: string;
};

/**
 * Hash of the exact content the owner approves (lines, quantities, prices, totals, dates, supplier, quote,
 * revision). Stable: lines sorted by product id, numbers as strings.
 * The `…Vnd` names are part of the hash of every approval already given, so they stay; the currency is added to the
 * content only when it is not VND. Hashes of VND orders are therefore the same as before ADR-005.
 */
export function contentHash(c: OrderContent): string {
  const canonical = {
    number: c.number,
    supplierId: c.supplierId,
    quoteId: c.quoteId,
    revision: c.revision,
    ...(c.currency === LEGACY_CURRENCY ? {} : { currency: c.currency }),
    lines: [...c.lines]
      .sort((a, b) => (a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0))
      .map((l) => ({
        productId: l.productId,
        qtyOrdered: l.qtyOrdered,
        unitPriceVnd: l.unitPriceMinor.toString(),
        moqUnits: l.moqUnits,
        leadDays: l.leadDays,
      })),
    subtotalVnd: c.subtotalMinor.toString(),
    shippingFeeVnd: c.shippingFeeMinor.toString(),
    totalVnd: c.totalMinor.toString(),
    expectedDeliveryDate: c.expectedDeliveryDate,
    deliveryDeadline: c.deliveryDeadline,
  };
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}
