/**
 * Manual payment of a purchase order (spec §6.2, §7). Pure rules; no database.
 *
 * StockAI moves no money and asks no bank. An entry is what a person says happened, and stays "recorded by hand" for
 * ever: RECONCILED_MANUAL means that a person compared the two totals, not that a bank confirmed anything.
 * The status is worked out from the entries each time, so it can never disagree with them.
 */
export const PAYMENT_STATUSES = ["NOT_RECORDED", "MANUALLY_RECORDED", "RECONCILED_MANUAL", "NEEDS_REVIEW"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PAYMENT_METHODS = ["CASH", "BANK_TRANSFER", "E_WALLET", "CARD", "OTHER"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export type PaymentEntry = {
  id: string;
  seq: number;
  kind: "PAYMENT" | "VOID" | "CREDIT_TERMS" | "RECONCILED";
  amountMinor: bigint | null;
  payableMinor: bigint | null;
  /** YYYY-MM-DD */
  dueOn: string | null;
  voidsId: string | null;
};

export type PayableOrder = {
  status: string;
  shippingFeeMinor: bigint;
  lines: { qtyOrdered: number; qtyReceived: number; qtyShort: number; unitPriceMinor: bigint }[];
};

/**
 * What the order comes to, in minor units of its currency.
 * - canceled or declined: nothing;
 * - under review or closed: the good units that arrived, plus delivery. Damaged, wrong and missing units are not owed;
 * - before that: everything still expected, plus delivery.
 */
export function payableMinor(o: PayableOrder): bigint {
  if (o.status === "CANCELED" || o.status === "REJECTED") return 0n;
  const settled = o.status === "NEEDS_REVIEW" || o.status === "CLOSED";
  return o.lines.reduce((sum, l) => sum + BigInt(settled ? l.qtyReceived : l.qtyOrdered - l.qtyShort) * l.unitPriceMinor, o.shippingFeeMinor);
}

/** Why an order cannot be closed yet, on the payment side. Null: it can. */
export type CloseBlock = "PAYMENT_MISSING" | "CREDIT_TERMS_EXPIRED" | "PAYMENT_NEEDS_REVIEW";

export type PaymentState = {
  status: PaymentStatus;
  payableMinor: bigint;
  paidMinor: bigint;
  /** still to pay; 0 once a person accepted the difference */
  outstandingMinor: bigint;
  /** agreed last day to pay; null without credit terms or when nothing is outstanding */
  dueOn: string | null;
  overdue: boolean;
  closeBlock: CloseBlock | null;
};

/** `today`: the store's own calendar day, YYYY-MM-DD. */
export function paymentState(order: PayableOrder, entries: readonly PaymentEntry[], today: string): PaymentState {
  const sorted = [...entries].sort((a, b) => a.seq - b.seq);
  const voided = new Set(sorted.map((e) => e.voidsId));
  const standing = sorted.filter((e) => e.kind === "PAYMENT" && !voided.has(e.id));
  const payable = payableMinor(order);
  const paid = standing.reduce((s, e) => s + e.amountMinor!, 0n);

  // a comparison stands until a payment is added or taken back
  const lastMoney = sorted.findLast((e) => e.kind === "PAYMENT" || e.kind === "VOID")?.seq ?? 0;
  const compared = sorted.findLast((e) => e.kind === "RECONCILED" && e.seq > lastMoney) ?? null;
  let status: PaymentStatus;
  if (compared) status = compared.payableMinor === payable ? "RECONCILED_MANUAL" : "NEEDS_REVIEW"; // the order came to something else since
  else if (paid > payable) status = "NEEDS_REVIEW"; // paid too much, or paid on a canceled order
  else status = standing.length > 0 ? "MANUALLY_RECORDED" : "NOT_RECORDED";

  const outstanding = status === "RECONCILED_MANUAL" || paid >= payable ? 0n : payable - paid;
  const terms = sorted.findLast((e) => e.kind === "CREDIT_TERMS")?.dueOn ?? null;
  const dueOn = outstanding > 0n ? terms : null;
  const overdue = dueOn !== null && dueOn < today;
  const closeBlock: CloseBlock | null =
    status === "NEEDS_REVIEW" ? "PAYMENT_NEEDS_REVIEW" : outstanding === 0n ? null : dueOn === null ? "PAYMENT_MISSING" : overdue ? "CREDIT_TERMS_EXPIRED" : null;
  return { status, payableMinor: payable, paidMinor: paid, outstandingMinor: outstanding, dueOn, overdue, closeBlock };
}
