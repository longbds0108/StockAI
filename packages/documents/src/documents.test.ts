import { mkdtemp, readdir, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterAll, describe, expect, it } from "vitest";
import { parseInvoiceText } from "@stockai/domain";
import { ExtractionError, PdfTextProvider, TesseractProvider } from "./extract";
import { makeBlankPdf, makeInvoicePng, makeTableInvoicePng, makeTextPdf, SYNTHETIC_INVOICE_LINES } from "./fixtures";
import { eraseRuling } from "./ruling";
import { DOCUMENT_LIMITS, inspectFile, sniffType } from "./sniff";
import { LocalFsStorage, newObjectKey } from "./storage";

const STORE = "7d0c3b0e-1a2b-4c3d-8e9f-0a1b2c3d4e5f";

describe("file inspection", () => {
  it("detects the type from the bytes, not the name", async () => {
    const png = await makeInvoicePng(["SYNTHETIC"]);
    expect(sniffType(png)).toBe("image/png");
    expect(sniffType(await sharp(png).jpeg().toBuffer())).toBe("image/jpeg");
    expect(sniffType(await sharp(png).webp().toBuffer())).toBe("image/webp");
    expect(sniffType(makeTextPdf(["x"]))).toBe("application/pdf");
    expect(sniffType(Buffer.from("<html><script>alert(1)</script>"))).toBeNull();
    expect(sniffType(Buffer.from("MZ\x90\x00 fake exe"))).toBeNull();
    const heic = Buffer.alloc(16);
    heic.write("ftypheic", 4, "latin1");
    expect(sniffType(heic)).toBe("heic");
  });

  it("accepts a valid image and a PDF with page counts", async () => {
    expect(await inspectFile(await makeInvoicePng(["SYNTHETIC"]))).toMatchObject({ ok: true, contentType: "image/png", pageCount: 1 });
    expect(await inspectFile(makeTextPdf(["SYNTHETIC"], 3))).toMatchObject({ ok: true, contentType: "application/pdf", pageCount: 3 });
  });

  it("rejects empty, oversized, corrupt, disguised, too-many-pages and huge images", async () => {
    expect(await inspectFile(new Uint8Array())).toEqual({ ok: false, reason: "EMPTY" });
    expect(await inspectFile(new Uint8Array(DOCUMENT_LIMITS.maxBytes + 1))).toEqual({ ok: false, reason: "TOO_LARGE" });
    const png = await makeInvoicePng(["SYNTHETIC"]);
    expect(await inspectFile(png.subarray(0, 40))).toEqual({ ok: false, reason: "CORRUPT" });
    expect(await inspectFile(Buffer.from("%PDF-1.4 not really a pdf"))).toEqual({ ok: false, reason: "CORRUPT" });
    expect(await inspectFile(Buffer.from("GIF89a"))).toEqual({ ok: false, reason: "UNSUPPORTED_TYPE" });
    expect(await inspectFile(makeTextPdf(["x"], 11))).toEqual({ ok: false, reason: "TOO_MANY_PAGES" });
    const wide = await sharp({ create: { width: 13_000, height: 8, channels: 3, background: "#fff" } }).png().toBuffer();
    expect(await inspectFile(wide)).toEqual({ ok: false, reason: "IMAGE_TOO_LARGE" });
  });
});

describe("local storage", () => {
  it("stores privately under random keys and refuses path tricks", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "stockai-docs-test-"));
    const s = new LocalFsStorage(root);
    const key = newObjectKey(STORE);
    expect(key.startsWith(`${STORE}/`)).toBe(true);
    await s.put(key, Buffer.from("SYNTHETIC"));
    expect((await s.get(key)).toString()).toBe("SYNTHETIC");
    expect((await stat(path.join(root, key))).mode & 0o777).toBe(0o600);
    expect(await readdir(path.join(root, STORE))).toHaveLength(1); // no temp file left behind
    await expect(s.get(`${STORE}/../../etc/passwd`)).rejects.toThrow(/Invalid storage key/);
    await expect(s.get("../x")).rejects.toThrow(/Invalid storage key/);
    await expect(s.put(`${STORE}/not-a-uuid`, Buffer.from("x"))).rejects.toThrow(/Invalid storage key/);
    expect(() => new LocalFsStorage("relative/dir")).toThrow();
  });
});

describe("PDF text layer", () => {
  it("reads rows in order and the parser builds a draft", async () => {
    const out = await new PdfTextProvider().extract(makeTextPdf(SYNTHETIC_INVOICE_LINES));
    expect(out.provider).toBe("pdf-text");
    expect(out.lines.map((l) => l.text)).toEqual(SYNTHETIC_INVOICE_LINES);
    const d = parseInvoiceText(out.lines);
    expect(d).toMatchObject({ invoiceNumber: "SYN-0042", documentDate: "2026-12-20", totalMinor: "503000" });
    expect(d.lines.map((l) => [l.qty, l.unitCostMinor, l.lineTotalMinor])).toEqual([
      [2, "180000", "360000"],
      [1, "95000", "95000"],
      [12, "4000", "48000"],
    ]);
    expect(d.warnings).not.toContain("TOTAL_MISMATCH");
  });

  it("reports a PDF without text as a non-retryable failure", async () => {
    const err = await new PdfTextProvider().extract(makeBlankPdf()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ExtractionError);
    expect(err).toMatchObject({ code: "PDF_NO_TEXT", retryable: false });
  });
});

describe("Tesseract OCR (real engine, Vietnamese model, synthetic image)", () => {
  const ocr = new TesseractProvider();
  afterAll(() => ocr.close());

  it("reads a Vietnamese invoice image well enough to draft its lines", async () => {
    const out = await ocr.extract(await makeInvoicePng());
    expect(out.provider).toBe("tesseract-vie");
    expect(out.meanConfidence).toBeGreaterThan(0.6);
    const d = parseInvoiceText(out.lines);
    // OCR is imperfect: require the numbers that drive stock, not exact names
    const got = d.lines.map((l) => [l.qty, l.unitCostMinor, l.lineTotalMinor]);
    expect(got).toEqual(expect.arrayContaining([[2, "180000", "360000"], [12, "4000", "48000"]]));
    expect(d.totalMinor).toBe("503000");
  }, 120_000);

  it.each([
    ["straight", { border: 2 }],
    ["thick borders, small text", { border: 4, fontSize: 18 }],
    ["tilted by 2 degrees", { border: 2, tilt: 2 }],
  ])("reads every row of a table with borders: %s", async (_name, opts) => {
    const out = await ocr.extract(await makeTableInvoicePng(opts));
    const draft = parseInvoiceText(out.lines);
    expect(draft.lines.map((l) => [l.qty, l.unitCostMinor])).toEqual([[24, "8000"], [30, "4000"], [5, "90000"], [6, "45000"]]);
    expect(draft.totalMinor).toBe("1032000");
  }, 60_000);

  it("leaves a page without borders untouched", async () => {
    const page = await makeTableInvoicePng({ border: 0 });
    expect(await eraseRuling(page)).toBe(page);
  });

  it("fails cleanly on an image without text", async () => {
    const blank = await sharp({ create: { width: 800, height: 600, channels: 3, background: "#fff" } }).png().toBuffer();
    await expect(ocr.extract(blank)).rejects.toMatchObject({ code: "NO_TEXT", retryable: false });
  }, 120_000);
});
