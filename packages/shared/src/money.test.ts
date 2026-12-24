import { describe, expect, it } from "vitest";
import { formatUsdc6, formatVnd, MoneyFormatError, parseUsdc6, parseVnd, toNative18, toUsdc6Floor } from "./money";

describe("parseUsdc6", () => {
  it("parses up to 6 decimals into micro units", () => {
    expect(parseUsdc6("1")).toBe(1_000_000n);
    expect(parseUsdc6("0.25")).toBe(250_000n);
    expect(parseUsdc6("2.000001")).toBe(2_000_001n);
  });
  it.each(["0", "0.000000", "-1", "1.0000001", "1e6", "", " ", "1,5", "abc", "1."])("rejects %j", (v) => {
    expect(() => parseUsdc6(v)).toThrow(MoneyFormatError);
  });
});

describe("decimals bridge", () => {
  it("converts 1 USDC6 unit to 10^12 native units and floors back", () => {
    expect(toNative18(1_000_000n)).toBe(1_000_000_000_000_000_000n);
    expect(toUsdc6Floor(1_999_999_999_999n)).toBe(1n);
    expect(toUsdc6Floor(999_999_999_999n)).toBe(0n);
  });
});

describe("VND", () => {
  it("parses whole dong only", () => {
    expect(parseVnd("180000")).toBe(180_000n);
    expect(() => parseVnd("180000.5")).toThrow(MoneyFormatError);
    expect(() => parseVnd("-1")).toThrow(MoneyFormatError);
  });
  it("formats with Vietnamese grouping", () => {
    expect(formatVnd(1_234_567n)).toBe("1.234.567 ₫");
    expect(formatUsdc6(2_500_000n)).toBe("2.5");
    expect(formatUsdc6(1_000_000n)).toBe("1");
  });
});
