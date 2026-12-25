import { describe, expect, it } from "vitest";
import { nextStatus, contentHash, OPEN_ORDER_STATUSES, INBOUND_STATUSES, type OrderAction, type OrderContent, type OrderStatus } from "@/lib/server/procurement/state";
import { computeTrust, TRUST_MIN_SAMPLE } from "@/lib/server/procurement/trust";
import { hashLinkToken, newLinkToken } from "@/lib/server/procurement/links";
import { minorFromInput, qtyFromInput } from "@/lib/server/procurement/money";
import { buildZaloText } from "@/lib/server/services/supplier-links";
import { canonicalJson, evidenceManifest, proofHashOf } from "@/lib/server/procurement/evidence";

const ACTIONS: OrderAction[] = [
  "submit",
  "approve",
  "reject",
  "cancel",
  "supplier_confirm",
  "supplier_reject",
  "dispatch",
  "receive_partial",
  "receive_full",
  "flag_review",
  "resume_review",
  "close",
];

/** Every (status, action) pair: the table allows exactly the listed transitions and nothing else. */
const ALLOWED: Partial<Record<OrderAction, OrderStatus[]>> = {
  submit: ["DRAFT"],
  approve: ["PENDING_APPROVAL"],
  reject: ["PENDING_APPROVAL"],
  // ADR-003: cancel only before goods leave the supplier; after dispatch the order goes through review or a dispute
  cancel: ["DRAFT", "PENDING_APPROVAL", "APPROVED", "SUPPLIER_CONFIRMED"],
  supplier_confirm: ["APPROVED"],
  supplier_reject: ["APPROVED"],
  dispatch: ["SUPPLIER_CONFIRMED"],
  receive_partial: ["SUPPLIER_CONFIRMED", "AWAITING_DELIVERY", "PARTIALLY_RECEIVED"],
  receive_full: ["SUPPLIER_CONFIRMED", "AWAITING_DELIVERY", "PARTIALLY_RECEIVED"],
  flag_review: ["PARTIALLY_RECEIVED"],
  resume_review: ["NEEDS_REVIEW"],
  // a short close is only possible from review (remainder recorded as short) or from a fully received order
  close: ["RECEIVED", "NEEDS_REVIEW"],
};
const STATUSES: OrderStatus[] = [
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
];

describe("order state machine", () => {
  it("allows exactly the documented transitions and rejects every other (status, action) pair", () => {
    for (const status of STATUSES) {
      for (const action of ACTIONS) {
        const allowed = ALLOWED[action]?.includes(status) ?? false;
        if (allowed) expect(() => nextStatus(status, action)).not.toThrow();
        else expect(() => nextStatus(status, action), `${status} + ${action}`).toThrow(expect.objectContaining({ code: "INVALID_TRANSITION" }));
      }
    }
  });

  it("NEEDS_REVIEW blocks receiving until the owner resumes or closes it (spec 6.2)", () => {
    expect(() => nextStatus("NEEDS_REVIEW", "receive_partial")).toThrow(expect.objectContaining({ code: "INVALID_TRANSITION" }));
    expect(() => nextStatus("NEEDS_REVIEW", "receive_full")).toThrow(expect.objectContaining({ code: "INVALID_TRANSITION" }));
    expect(nextStatus("NEEDS_REVIEW", "resume_review")).toBe("PARTIALLY_RECEIVED");
    expect(nextStatus("NEEDS_REVIEW", "close")).toBe("CLOSED");
  });

  it("a partially received order is never completed by itself: only full receipt or review", () => {
    expect(nextStatus("PARTIALLY_RECEIVED", "flag_review")).toBe("NEEDS_REVIEW");
    expect(() => nextStatus("PARTIALLY_RECEIVED", "close")).toThrow(expect.objectContaining({ code: "INVALID_TRANSITION" }));
  });

  it("terminal states accept no action", () => {
    for (const s of ["CLOSED", "REJECTED", "CANCELED"] as OrderStatus[]) {
      for (const a of ACTIONS) expect(() => nextStatus(s, a)).toThrow();
    }
  });

  it("inbound stock counts only supplier-confirmed statuses; approved but unanswered is not inbound", () => {
    expect(INBOUND_STATUSES).toEqual(["SUPPLIER_CONFIRMED", "AWAITING_DELIVERY", "PARTIALLY_RECEIVED", "NEEDS_REVIEW"]);
    expect(INBOUND_STATUSES).not.toContain("APPROVED");
    expect(OPEN_ORDER_STATUSES).toContain("APPROVED");
  });
});

const content: OrderContent = {
  number: "PO-1",
  supplierId: "s1",
  quoteId: "q1",
  revision: 2,
  lines: [
    { productId: "b", qtyOrdered: 3, unitPriceMinor: 20000n, moqUnits: 1, leadDays: 3 },
    { productId: "a", qtyOrdered: 5, unitPriceMinor: 10000n, moqUnits: 5, leadDays: 2 },
  ],
  currency: "VND",
  subtotalMinor: 110000n,
  shippingFeeMinor: 50000n,
  totalMinor: 160000n,
  expectedDeliveryDate: "2026-12-30",
  deliveryDeadline: "2027-01-01T16:59:00.000Z",
};

describe("approval hash", () => {
  it("is stable under line order and changes with any approved term", () => {
    const h = contentHash(content);
    expect(contentHash({ ...content, lines: [...content.lines].reverse() })).toBe(h);
    expect(contentHash({ ...content, lines: [{ ...content.lines[0]!, qtyOrdered: 4 }, content.lines[1]!] })).not.toBe(h);
    expect(contentHash({ ...content, totalMinor: 160001n })).not.toBe(h);
    expect(contentHash({ ...content, revision: 3 })).not.toBe(h);
    expect(contentHash({ ...content, expectedDeliveryDate: "2026-12-31" })).not.toBe(h);
  });
});

describe("approval hash across currencies (ADR-005)", () => {
  it("a VND order keeps the hash it had before currencies existed", () => {
    // computed with the code of commit 539daa1: approved orders in the database must still verify
    expect(contentHash(content)).toBe("fe8914625739cd6b1c6d575cc2afc579faa3520b8b7db60d8527523a9afedd83");
  });
  it("the same digits in another currency are another order", () => {
    expect(contentHash({ ...content, currency: "USDC" })).not.toBe(contentHash(content));
    expect(contentHash({ ...content, currency: "USDC" })).not.toBe(contentHash({ ...content, currency: "USD" }));
  });
});

describe("supplier trust score", () => {
  it("shows no score below the minimum sample, and says why", () => {
    const r = computeTrust({ verified: 4, onTime: 4, fullQty: 4, confirmed: 4, completed: 4, canceledAfterConfirm: 0, complaints: 0 });
    expect(r.state).toBe("INSUFFICIENT_EVIDENCE");
    expect(r.score).toBeNull();
    expect(r.minSample).toBe(TRUST_MIN_SAMPLE);
    expect(r.transactionCount).toBe(4);
  });

  it("applies the published formula once the sample is large enough", () => {
    const r = computeTrust({ verified: 10, onTime: 8, fullQty: 6, confirmed: 10, completed: 9, canceledAfterConfirm: 1, complaints: 2 });
    // 0.35*0.8 + 0.30*0.6 + 0.20*0.9 + 0.15*0.9 = 0.28 + 0.18 + 0.18 + 0.135 = 0.775 -> 78 (77.5 rounds to 78)
    expect(r.state).toBe("SCORED");
    expect(r.score).toBe(78);
    expect(r.rates).toEqual({ onTime: 0.8, fullQty: 0.6, completion: 0.9, cancellation: 0.1 });
    expect(r.complaints).toBe(2);
    expect(r.formula).toContain("0.35");
  });

  it("a supplier with no confirmed orders has no score even with receipts", () => {
    const r = computeTrust({ verified: 6, onTime: 6, fullQty: 6, confirmed: 0, completed: 0, canceledAfterConfirm: 0, complaints: 0 });
    expect(r.state).toBe("INSUFFICIENT_EVIDENCE");
  });
});

describe("tokens, money and text", () => {
  it("link tokens are 256-bit base64url and the stored value is a digest, not the token", () => {
    const t = newLinkToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(hashLinkToken(t)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashLinkToken(t)).not.toContain(t);
    expect(newLinkToken()).not.toBe(t);
  });

  it("VND and quantities accept whole numbers only", () => {
    expect(minorFromInput(930000, "x")).toBe(930000n);
    expect(minorFromInput("930000", "x")).toBe(930000n);
    expect(() => minorFromInput("9.5", "x")).toThrow();
    expect(() => minorFromInput(-1, "x")).toThrow();
    expect(() => qtyFromInput(0, "q")).toThrow();
    expect(qtyFromInput(0, "q", false)).toBe(0);
    expect(() => qtyFromInput(1.5, "q")).toThrow();
    // text from forms: whole numbers pass, anything else is refused
    expect(qtyFromInput("168", "hours")).toBe(168);
    expect(qtyFromInput(" 6 ", "q")).toBe(6);
    expect(() => qtyFromInput("1.5", "q")).toThrow();
    expect(() => qtyFromInput("1e3", "q")).toThrow();
    expect(() => qtyFromInput("", "q")).toThrow();
  });

  it("the Zalo order text names the store, the lines, the total and the confirmation link", () => {
    const text = buildZaloText({
      region: { language: "vi", locale: "vi-VN", timezone: "Asia/Ho_Chi_Minh", currency: "VND", unitSystem: "METRIC" },
      currency: "VND",
      storeName: "Tạp hóa An",
      supplierName: "Công ty A",
      number: "PO-20261224-ABC123",
      lines: [{ productName: "Coca-Cola", baseUnit: "lon", qtyOrdered: 5, unitPriceMinor: 10000n, lineTotalMinor: 50000n }],
      shippingFeeMinor: 0n,
      totalMinor: 50000n,
      expectedDeliveryDate: "2026-12-30",
      url: "https://example.test/supplier#abc",
      expiresAt: new Date("2026-12-31T00:00:00Z"),
    });
    expect(text).toContain("Tạp hóa An");
    expect(text).toContain("Coca-Cola: 5 lon");
    expect(text).toContain("https://example.test/supplier#abc");
    expect(text).not.toMatch(/[\u0000-\u0008]/);
  });
});

describe("delivery evidence hashes are deterministic", () => {
  const base = { orderId: "11111111-1111-4111-8111-111111111111", kind: "NOTE" as const, documentSha256: null, trackingNumber: null, note: "Người nhận ký đủ", recordedBy: "22222222-2222-4222-8222-222222222222", at: new Date("2026-12-24T02:00:00.000Z") };

  it("canonical JSON sorts keys and has no whitespace, so the same record always gives the same bytes", () => {
    expect(canonicalJson({ b: 1, a: { d: "x", c: [2, 1] } })).toBe('{"a":{"c":[2,1],"d":"x"},"b":1}');
  });

  it("a proof hash changes when any field changes, including a note edit", () => {
    const h = proofHashOf(base);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(proofHashOf({ ...base, note: "Người nhận ký đủ." })).not.toBe(h);
    expect(proofHashOf({ ...base, at: new Date("2026-12-24T02:00:00.001Z") })).not.toBe(h);
  });

  it("the evidence manifest does not depend on the order the proofs were read in", () => {
    const a = { proofHash: "a".repeat(64), kind: "PHOTO" as const, documentSha256: "b".repeat(64), at: "2026-12-24T02:00:00.000Z" };
    const b = { proofHash: "c".repeat(64), kind: "NOTE" as const, documentSha256: null, at: "2026-12-24T03:00:00.000Z" };
    const one = evidenceManifest("o-1", [a, b]);
    const two = evidenceManifest("o-1", [b, a]);
    expect(one.evidenceHash).toBe(two.evidenceHash);
    expect(one.count).toBe(2);
    expect(one.evidenceHash).not.toBe(evidenceManifest("o-1", [a]).evidenceHash);
  });
});
