import { describe, expect, it } from "vitest";
import { csvCell, normalizeHeader, parseBoolLoose, parseCsv, parseDateLoose, parseDecimalLoose, parseIntLoose, toCsv } from "./csv";

describe("parseCsv", () => {
  it("reads quoted fields, escaped quotes, CRLF, BOM and Vietnamese text", () => {
    const r = parseCsv('\uFEFFsku,name\r\nA1,"Sữa ""Vinamilk"", hộp"\r\n\r\nB2,Mì Hảo Hảo\r\n', { maxRows: 10 });
    expect(r).toEqual({
      ok: true,
      delimiter: ",",
      header: ["sku", "name"],
      rows: [
        { line: 2, cells: ["A1", 'Sữa "Vinamilk", hộp'] },
        { line: 4, cells: ["B2", "Mì Hảo Hảo"] },
      ],
    });
  });

  it("detects a semicolon delimiter and keeps line numbers across quoted newlines", () => {
    const r = parseCsv('sku;name\nA;"dòng 1\ndòng 2"\nB;x', { maxRows: 10 });
    expect(r.ok && r.delimiter).toBe(";");
    expect(r.ok && r.rows.map((x) => x.line)).toEqual([2, 4]);
  });

  it("rejects bad input", () => {
    expect(parseCsv("", { maxRows: 5 })).toMatchObject({ ok: false, error: "EMPTY" });
    expect(parseCsv("a,b\n1,\uFFFD", { maxRows: 5 })).toMatchObject({ ok: false, error: "NOT_UTF8" });
    expect(parseCsv('a\n"open', { maxRows: 5 })).toMatchObject({ ok: false, error: "UNTERMINATED_QUOTE", line: 2 });
    expect(parseCsv("a\n1\n2\n3", { maxRows: 2 })).toMatchObject({ ok: false, error: "TOO_MANY_ROWS" });
    expect(parseCsv("SKU,sku\n1,2", { maxRows: 5 })).toMatchObject({ ok: false, error: "HEADER_DUPLICATE" });
  });

  it("normalizes headers", () => {
    expect(normalizeHeader(" Opening Qty ")).toBe("opening_qty");
    expect(normalizeHeader("Tồn đầu")).toBe("ton_dau");
  });
});

describe("csv export", () => {
  it("neutralizes formula cells and quotes delimiters", () => {
    expect(csvCell("=HYPERLINK(\"x\")")).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell("+1")).toBe("'+1");
    expect(csvCell("@SUM")).toBe("'@SUM");
    expect(csvCell("-5")).toBe("'-5");
    expect(csvCell(-5)).toBe("-5");
    expect(csvCell("a;b")).toBe('"a;b"');
    expect(csvCell(null)).toBe("");
    expect(toCsv([["a", 1]])).toBe("\uFEFFa,1\r\n");
  });

  it("round-trips through the parser", () => {
    const rows = [["sku", "name"], ["X", 'He said "hi", ok'], ["Y", "line\nbreak"]];
    const r = parseCsv(toCsv(rows), { maxRows: 10 });
    expect(r.ok && r.rows.map((x) => x.cells)).toEqual(rows.slice(1));
  });
});

describe("loose value parsers", () => {
  it("integers", () => {
    expect(parseIntLoose("10.000")).toBe(10000);
    expect(parseIntLoose(" 1,200 ")).toBe(1200);
    expect(parseIntLoose("-1")).toBeNull();
    expect(parseIntLoose("1.5e3")).toBeNull();
    expect(parseIntLoose("")).toBeNull();
  });
  it("decimals", () => {
    expect(parseDecimalLoose("2,5")).toBe("2.5");
    expect(parseDecimalLoose("007")).toBe("7");
    expect(parseDecimalLoose("1.2345")).toBeNull();
    expect(parseDecimalLoose("1,000.5")).toBeNull();
  });
  it("dates", () => {
    expect(parseDateLoose("2026-12-01")).toBe("2026-12-01");
    expect(parseDateLoose("1/12/2026")).toBe("2026-12-01");
    expect(parseDateLoose("31/02/2026")).toBeNull();
    expect(parseDateLoose("12/31/2026")).toBeNull();
  });
  it("booleans", () => {
    expect(parseBoolLoose("Có")).toBe(true);
    expect(parseBoolLoose("không")).toBe(false);
    expect(parseBoolLoose("")).toBe(false);
    expect(parseBoolLoose("maybe")).toBeNull();
  });
});
