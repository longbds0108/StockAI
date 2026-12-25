import { describe, expect, it } from "vitest";
import { convertMinor, crossRate, CURRENCY_CODES, CurrencyError, formatMoney, fromMinor, moneyInputText, parseMoneyInput, toMinor } from "./currency";
import { convertMeasure, countryProfile, formatLocale, isLocaleTag, isTimeZone, suggestedUnits, unitLabel, zonedTime } from "./region";
import { createProductSchema, createStoreSchema } from "./api";

const sp = (s: string) => s.replace(/[\u00a0\u202f]/g, " ");

describe("money in minor units", () => {
  it("each currency has its own decimals and round-trips", () => {
    expect(toMinor("1.25", "USDC")).toBe(1_250_000n);
    expect(toMinor("1.25", "EUR")).toBe(125n);
    expect(toMinor("125", "JPY")).toBe(125n);
    for (const c of CURRENCY_CODES) expect(toMinor(fromMinor(123_456_789n, c), c)).toBe(123_456_789n);
  });
  it("refuses more decimals than the currency has, signs and exponents", () => {
    for (const [v, c] of [["1.5", "VND"], ["1.5", "JPY"], ["1.001", "USD"], ["1.0000001", "USDC"], ["-1", "USD"], ["1e3", "USD"], ["", "USD"]] as const) expect(() => toMinor(v, c)).toThrow(CurrencyError);
    expect(() => toMinor("1", "XYZ")).toThrow(/UNSUPPORTED_CURRENCY/);
  });
  it("typed amounts follow the reader's locale and are never guessed", () => {
    expect(parseMoneyInput("10.000", "VND", "vi-VN")).toBe(10_000n);
    expect(parseMoneyInput("10,000", "VND", "en")).toBe(10_000n);
    expect(parseMoneyInput("1,234.5", "USD", "en-US")).toBe(123_450n);
    expect(parseMoneyInput("1.234,5", "EUR", "vi-VN")).toBe(123_450n);
    expect(parseMoneyInput("$12.5", "USD", "en-US")).toBe(1_250n);
    for (const [v, c, l] of [["10.000", "VND", "en"], ["12,5", "USD", "en-US"], ["1,23,456", "USD", "en-US"], ["1.5", "USD", "vi-VN"], ["abc", "USD", "en"]] as const) expect(() => parseMoneyInput(v, c, l), v).toThrow(CurrencyError);
  });
  it("shows the original amount exactly and always names the currency", () => {
    expect(sp(formatMoney(10_000n, "VND", "vi-VN"))).toBe("10.000 ₫");
    expect(formatMoney(1_250_000n, "USDC", "en")).toBe("1.25 USDC");
    expect(formatMoney(1n, "USDC", "en")).toBe("0.000001 USDC");
    expect(formatMoney(123_456n, "USD", "en-US")).toBe("$1,234.56");
    expect(formatMoney(9_007_199_254_740_993n, "VND", "en")).toContain("9,007,199,254,740,993");
    expect(formatMoney(null, "USD", "en")).toBe("—");
    expect(moneyInputText(1_250n, "EUR", "vi-VN")).toBe("12,5");
  });
  it("converts with integer arithmetic, rounded half away from zero", () => {
    expect(convertMinor(100_000n, "VND", "USD", crossRate("25000", "1"))).toBe(400n);
    expect(convertMinor(4_000_000n, "USDC", "VND", "25000")).toBe(100_000n);
    expect(convertMinor(1n, "JPY", "USD", "0.005")).toBe(1n);
    expect(() => convertMinor(1n, "USD", "VND", "0")).toThrow(CurrencyError);
  });
});

describe("countries, time zones and units", () => {
  it("a wall-clock time maps to one instant, daylight saving included", () => {
    expect(zonedTime("2026-12-25", "23:59", "Asia/Ho_Chi_Minh").toISOString()).toBe("2026-12-25T16:59:00.000Z");
    expect(zonedTime("2027-07-01", "12:00", "America/New_York").toISOString()).toBe("2027-07-01T16:00:00.000Z");
    expect(zonedTime("2027-01-01", "12:00", "America/New_York").toISOString()).toBe("2027-01-01T17:00:00.000Z");
    expect(zonedTime("2027-03-14", "12:00", "America/New_York").toISOString()).toBe("2027-03-14T16:00:00.000Z");
  });
  it("validates zones and locales", () => {
    expect(isTimeZone("Asia/Tokyo")).toBe(true);
    expect(isTimeZone("Mars/Base")).toBe(false);
    expect(isLocaleTag("vi-VN")).toBe(true);
    expect(isLocaleTag("fr-FR")).toBe(false);
    expect(formatLocale("en", "vi-VN", "VN")).toBe("en-VN");
    expect(countryProfile("BR")).toMatchObject({ locale: "en-BR", timezone: "UTC", localCurrency: null });
  });
  it("names known units per language and leaves what the owner typed alone", () => {
    expect(unitLabel("lon", "en")).toBe("can");
    expect(unitLabel("Thùng", "en")).toBe("carton");
    expect(unitLabel("bottle", "vi")).toBe("chai");
    for (const own of ["lon", "chiếc", "bịch", "Thùng", "can", "khay"]) expect(unitLabel(own, "vi")).toBe(own);
    expect(unitLabel("khay", "en")).toBe("khay");
    expect(suggestedUnits("en", "US")).toContain("lb");
    expect(suggestedUnits("en", "METRIC")).not.toContain("lb");
    expect(convertMeasure(1, "kg", "lb")).toBeCloseTo(2.2046, 3);
    expect(convertMeasure(1, "kg", "L")).toBeNull();
  });
});

describe("requests", () => {
  const base = { name: "Shop", category: "GROCERY" as const };
  it("a new store is USDC and English; the old Vietnamese request still gives a VND store", () => {
    expect(createStoreSchema.parse(base)).toMatchObject({ currency: "USDC", locale: "en", timezone: "UTC", country: null, unitSystem: "METRIC" });
    expect(createStoreSchema.parse({ ...base, country: "US" })).toMatchObject({ currency: "USDC", locale: "en-US", timezone: "America/New_York", unitSystem: "US" });
    expect(createStoreSchema.parse({ ...base, timezone: "Asia/Ho_Chi_Minh" })).toMatchObject({ currency: "VND", locale: "vi-VN", country: "VN" });
    for (const bad of [{ country: "XX" }, { currency: "BTC" }, { timezone: "Mars/Base" }, { locale: "xx" }]) expect(createStoreSchema.safeParse({ ...base, ...bad }).success).toBe(false);
  });
  it("one price per product: priceVnd is VND only", () => {
    const p = { sku: "A", name: "A", baseUnit: "can" };
    expect(createProductSchema.safeParse({ ...p, priceMinor: "1250000", priceCurrency: "USDC" }).success).toBe(true);
    expect(createProductSchema.safeParse({ ...p, priceVnd: "10000" }).success).toBe(true);
    expect(createProductSchema.safeParse({ ...p, priceVnd: "10000", priceCurrency: "USDC" }).success).toBe(false);
    expect(createProductSchema.safeParse({ ...p, priceVnd: "10000", priceMinor: "1" }).success).toBe(false);
  });
});
