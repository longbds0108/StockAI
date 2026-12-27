import { describe, expect, it } from "vitest";
import { payableMinor, paymentState, type PayableOrder, type PaymentEntry } from "./payments";

const TODAY = "2026-12-26";
// golden order of the specification (12.1): 3 packs of 24, 180,000 ₫ a pack, 30,000 ₫ delivery
const order = (over: Partial<PayableOrder> = {}, line: Partial<PayableOrder["lines"][number]> = {}): PayableOrder => ({
  status: "RECEIVED",
  shippingFeeMinor: 30_000n,
  lines: [{ qtyOrdered: 72, qtyReceived: 72, qtyShort: 0, unitPriceMinor: 7_500n, ...line }],
  ...over,
});
let seq = 0;
const entry = (kind: PaymentEntry["kind"], over: Partial<PaymentEntry> = {}): PaymentEntry => ({ id: `e${++seq}`, seq, kind, amountMinor: null, payableMinor: null, dueOn: null, voidsId: null, ...over });
const pay = (amountMinor: bigint) => entry("PAYMENT", { amountMinor });

describe("payable", () => {
  it("golden: 540,000 + 30,000 = 570,000", () => expect(payableMinor(order())).toBe(570_000n));
  it("closed short: only good units that arrived, plus delivery", () => {
    expect(payableMinor(order({ status: "NEEDS_REVIEW" }, { qtyReceived: 48 }))).toBe(390_000n);
    expect(payableMinor(order({ status: "CLOSED" }, { qtyReceived: 48, qtyShort: 24 }))).toBe(390_000n);
  });
  it("nothing for a canceled or declined order", () => {
    expect(payableMinor(order({ status: "CANCELED" }))).toBe(0n);
    expect(payableMinor(order({ status: "REJECTED" }))).toBe(0n);
  });
});

describe("payment status", () => {
  it("nothing recorded: not paid, cannot close, and never shown as overdue without terms", () => {
    expect(paymentState(order(), [], TODAY)).toEqual({ status: "NOT_RECORDED", payableMinor: 570_000n, paidMinor: 0n, outstandingMinor: 570_000n, dueOn: null, overdue: false, closeBlock: "PAYMENT_MISSING" });
  });
  it("part, then the rest", () => {
    const first = pay(200_000n);
    expect(paymentState(order(), [first], TODAY)).toMatchObject({ status: "MANUALLY_RECORDED", outstandingMinor: 370_000n, closeBlock: "PAYMENT_MISSING" });
    expect(paymentState(order(), [first, pay(370_000n)], TODAY)).toMatchObject({ status: "MANUALLY_RECORDED", outstandingMinor: 0n, closeBlock: null });
  });
  it("too much needs review; taking it back clears it", () => {
    const wrong = pay(5_700_000n);
    expect(paymentState(order(), [wrong], TODAY)).toMatchObject({ status: "NEEDS_REVIEW", outstandingMinor: 0n, closeBlock: "PAYMENT_NEEDS_REVIEW" });
    expect(paymentState(order(), [wrong, entry("VOID", { amountMinor: 5_700_000n, voidsId: wrong.id })], TODAY)).toMatchObject({ status: "NOT_RECORDED", paidMinor: 0n, outstandingMinor: 570_000n });
  });
  it("paid, then canceled: needs review", () => {
    expect(paymentState(order({ status: "CANCELED" }), [pay(100_000n)], TODAY)).toMatchObject({ status: "NEEDS_REVIEW", payableMinor: 0n, outstandingMinor: 0n });
  });
  it("compared and equal; compared with an accepted difference", () => {
    expect(paymentState(order(), [pay(570_000n), entry("RECONCILED", { amountMinor: 570_000n, payableMinor: 570_000n })], TODAY)).toMatchObject({ status: "RECONCILED_MANUAL", closeBlock: null });
    expect(paymentState(order(), [pay(560_000n), entry("RECONCILED", { amountMinor: 560_000n, payableMinor: 570_000n })], TODAY)).toMatchObject({ status: "RECONCILED_MANUAL", outstandingMinor: 0n, closeBlock: null });
  });
  it("a comparison does not survive a new payment, a payment taken back, or an order that comes to something else", () => {
    const p = pay(570_000n);
    const done = entry("RECONCILED", { amountMinor: 570_000n, payableMinor: 570_000n });
    expect(paymentState(order(), [p, done, pay(1n)], TODAY).status).toBe("NEEDS_REVIEW");
    expect(paymentState(order(), [p, done, entry("VOID", { amountMinor: 570_000n, voidsId: p.id })], TODAY).status).toBe("NOT_RECORDED");
    expect(paymentState(order({ status: "NEEDS_REVIEW" }, { qtyReceived: 48 }), [p, done], TODAY)).toMatchObject({ status: "NEEDS_REVIEW", payableMinor: 390_000n });
  });
  it("credit terms: valid through the agreed day, replaced by newer ones, gone once paid", () => {
    const due = (dueOn: string) => entry("CREDIT_TERMS", { dueOn });
    expect(paymentState(order(), [due(TODAY)], TODAY)).toMatchObject({ status: "NOT_RECORDED", dueOn: TODAY, overdue: false, closeBlock: null });
    const old = due("2026-12-25");
    expect(paymentState(order(), [old], TODAY)).toMatchObject({ overdue: true, closeBlock: "CREDIT_TERMS_EXPIRED" });
    expect(paymentState(order(), [old, due("2027-01-15")], TODAY)).toMatchObject({ dueOn: "2027-01-15", overdue: false, closeBlock: null });
    expect(paymentState(order(), [old, pay(570_000n)], TODAY)).toMatchObject({ dueOn: null, overdue: false, closeBlock: null });
  });
  it("credit terms do not hide a payment that needs review", () => {
    expect(paymentState(order(), [entry("CREDIT_TERMS", { dueOn: "2027-01-15" }), pay(600_000n)], TODAY).closeBlock).toBe("PAYMENT_NEEDS_REVIEW");
  });
  it("the order of the rows does not matter, their numbers do", () => {
    const p = pay(570_000n);
    const r = entry("RECONCILED", { amountMinor: 570_000n, payableMinor: 570_000n });
    expect(paymentState(order(), [r, p], TODAY).status).toBe("RECONCILED_MANUAL");
  });
});
