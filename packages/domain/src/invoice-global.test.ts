import { describe, expect, it } from "vitest";
import { parseInvoiceText } from "./invoice";
import { parseDateLoose } from "./csv";

const lines = (s: string) => s.trim().split("\n").map((text) => ({ text: text.trim(), confidence: 0.95 }));

describe("invoices in other currencies (ADR-005)", () => {
  it("USD invoice: cents, English labels, month-first date for a US store", () => {
    const d = parseInvoiceText(
      lines(`Riverside Wholesale Inc
        Invoice No: INV-1042
        Date: 03/04/2027
        Description Qty Unit Price Amount
        1 Cola can 330ml 24 $0.50 $12.00
        2 Sparkling water 500ml 10 $1.25 $12.50
        Total: $24.50`),
      { defaultCurrency: "USDC", monthFirst: true },
    );
    expect(d).toMatchObject({ currency: "USD", documentDate: "2027-03-04", totalMinor: "2450" });
    expect(d.lines.map((l) => [l.qty, l.unitCostMinor, l.lineTotalMinor])).toEqual([[24, "50", "1200"], [10, "125", "1250"]]);
    expect(d.warnings).not.toContain("CURRENCY_ASSUMED");
  });
  it("an invoice that names no currency uses the store's and says so", () => {
    const d = parseInvoiceText(lines("Shop A\nTotal: 24.50"), { defaultCurrency: "EUR" });
    expect(d.currency).toBe("EUR");
    expect(d.warnings).toContain("CURRENCY_ASSUMED");
  });
  it("a dong mark after a space is dong, also in a USDC store", () => {
    const d = parseInvoiceText(lines("ACME Ltd\nGreen tea bottle 10 9.000 90.000\nTotal 90.000 đ"), { defaultCurrency: "USDC" });
    expect(d.currency).toBe("VND");
    expect(d.warnings).not.toContain("CURRENCY_ASSUMED");
  });
  it("a VND store is warned too when a foreign invoice shows no currency (OCR drops ¥ and ฿)", () => {
    const d = parseInvoiceText(lines("Osaka Trading\nGreen tea bottle 10 150 1,500\nTotal 1,500"), { defaultCurrency: "VND" });
    expect(d.warnings).toContain("CURRENCY_ASSUMED");
    expect(parseInvoiceText(lines("Công ty A\nTổng cộng: 503.000"), { defaultCurrency: "VND" }).warnings).not.toContain("CURRENCY_ASSUMED");
  });
  it("without options an invoice is read as before: whole dong", () => {
    const d = parseInvoiceText(lines("Công ty A\nNgày 20/12/2026\nTổng tiền thanh toán: 503.000"));
    expect(d).toMatchObject({ currency: "VND", totalMinor: "503000", documentDate: "2026-12-20" });
  });
  it("CSV dates: month first only when asked", () => {
    expect(parseDateLoose("03/04/2026")).toBe("2026-04-03");
    expect(parseDateLoose("03/04/2026", true)).toBe("2026-03-04");
    expect(parseDateLoose("25/12/2026", true)).toBeNull();
  });
});
