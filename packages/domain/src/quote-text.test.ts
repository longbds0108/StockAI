import { describe, expect, it } from "vitest";
import { readQuoteText } from "./quote-text";

const p = (id: string, sku: string, name: string, baseUnit = "bottle", packSize = 1) => ({ id, sku, name, barcode: null, baseUnit, packSize });
const PRODUCTS = [
  p("water", "WAT-500", "Mineral Water 500ml", "bottle", 24),
  p("cola", "COL-330", "Cola 330ml", "can", 24),
  p("milk", "SUA-180", "Sữa tươi 180ml", "hộp", 48),
  p("rice", "GAO-5", "Gạo thơm", "kg", 7),
];
const read = (text: string, locale = "en-US") => readQuoteText(text.split("\n"), PRODUCTS, locale);
const line = (text: string, locale?: string) => read(text, locale).lines[0];

describe("quote text", () => {
  it("reads an English message", () => {
    const r = read("Hi, today's prices:\nMineral Water 500ml: 0.20 USDC, MOQ 48, delivery 2 days\nCola 330ml 0.45 USDC min 24\nShipping fee 3.5 USDC\nValid until 2027-01-15");
    expect(r.lines).toEqual([
      { productId: "water", text: "Mineral Water 500ml: 0.20 USDC, MOQ 48, delivery 2 days", unitPriceMinor: "200000", moqUnits: 48, leadDays: 2, warnings: [] },
      { productId: "cola", text: "Cola 330ml 0.45 USDC min 24", unitPriceMinor: "450000", moqUnits: 24, leadDays: null, warnings: [] },
    ]);
    expect(r).toMatchObject({ shippingFeeMinor: "3500000", validUntil: "2027-01-15", unmatched: [] });
  });

  it("reads a Vietnamese message with a decimal comma and one delivery time for all", () => {
    const r = read("Sữa tươi 180ml giá 0,35 USDC tối thiểu 48 hộp\nGạo thơm 1,2 USDC/kg\nGiao hàng 2-3 ngày\nMiễn phí ship\nBáo giá có hiệu lực đến ngày 15/01/2027", "vi-VN");
    expect(r.lines).toMatchObject([
      { productId: "milk", unitPriceMinor: "350000", moqUnits: 48, leadDays: 3, warnings: [] },
      { productId: "rice", unitPriceMinor: "1200000", leadDays: 3, warnings: [] },
    ]);
    expect(r).toMatchObject({ shippingFeeMinor: "0", validUntil: "2027-01-15" });
  });

  it("never reads another currency as USDC", () => {
    for (const t of ["Cola 330ml 10.000đ", "Cola 330ml 10k", "Cola 330ml 10.000 VND", "Cola 330ml €0.40", "Cola 330ml 12 nghìn"]) {
      expect(line(t, "vi-VN"), t).toMatchObject({ productId: "cola", unitPriceMinor: null, warnings: ["OTHER_CURRENCY"] });
    }
    expect(line("Cola 330ml $0.45")).toMatchObject({ unitPriceMinor: "450000", warnings: ["DOLLAR_MARK"] });
    expect(read("Phí ship 20.000đ").shippingFeeMinor).toBeNull();
  });

  it("a pack price becomes a unit price only when it divides evenly", () => {
    expect(line("Cola 330ml 12 USDC/case, MOQ 2 cases")).toMatchObject({ unitPriceMinor: "500000", moqUnits: 48, warnings: ["PACK_PRICE"] });
    expect(line("Gạo thơm 1 USDC/bao")).toMatchObject({ unitPriceMinor: null, warnings: ["PACK_PRICE_UNCLEAR"] });
  });

  it("sizes and codes in a name are not prices", () => {
    expect(line("Cola 330ml")).toMatchObject({ unitPriceMinor: null, warnings: ["NO_PRICE"] });
    expect(line("COL-330 0.5")).toMatchObject({ productId: "cola", unitPriceMinor: "500000" });
  });

  it("shows what it could not place and keeps the first line of a repeated product", () => {
    const r = read("Orange juice 1L 2 USDC\nCola 330ml 0.45 USDC\nCola 330ml 0.40 USDC");
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]!.unitPriceMinor).toBe("450000");
    expect(r.unmatched).toEqual(["Orange juice 1L 2 USDC", "Cola 330ml 0.40 USDC"]);
  });

  it("is quick on hostile text", () => {
    const t0 = Date.now();
    read(`${"9,".repeat(4000)}\n${"moq ".repeat(2000)}\n${"giao ".repeat(2000)}1`);
    expect(Date.now() - t0).toBeLessThan(500);
  });
});
