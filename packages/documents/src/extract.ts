import { createRequire } from "node:module";
import path from "node:path";
import sharp from "sharp";
import { getDocumentProxy } from "unpdf";
import type { TextLine } from "@stockai/domain";
import { eraseRuling } from "./ruling";
import type { AcceptedType } from "./sniff";

/**
 * Swappable text extraction (spec §2 `ExtractionProvider`). Providers only turn bytes into text
 * lines with a confidence; they never see the database, the ledger or any tool. Their output is
 * untrusted text that the deterministic parser turns into a draft for human review.
 */
export interface ExtractionProvider {
  readonly name: string;
  supports(contentType: AcceptedType): boolean;
  extract(bytes: Uint8Array, contentType: AcceptedType): Promise<ExtractionOutput>;
}

export type ExtractionOutput = { provider: string; lines: TextLine[]; pageCount: number; meanConfidence: number };

export type ExtractionErrorCode = "PDF_NO_TEXT" | "NO_TEXT" | "TIMEOUT" | "ENGINE_FAILED" | "UNSUPPORTED" | "STORAGE_UNAVAILABLE" | "FILE_MISSING";

export class ExtractionError extends Error {
  constructor(
    readonly code: ExtractionErrorCode,
    readonly retryable: boolean,
    message?: string,
  ) {
    super(message ?? code);
  }
}

/* ---------------- PDF with a text layer (e-invoices): exact text, no OCR ---------------- */

type PdfTextItem = { str: string; transform: number[]; width: number };

export class PdfTextProvider implements ExtractionProvider {
  readonly name = "pdf-text";
  supports(t: AcceptedType) {
    return t === "application/pdf";
  }
  async extract(bytes: Uint8Array): Promise<ExtractionOutput> {
    const pdf = await getDocumentProxy(new Uint8Array(bytes));
    try {
      const lines: TextLine[] = [];
      for (let p = 1; p <= pdf.numPages; p++) {
        const page = await pdf.getPage(p);
        const content = await page.getTextContent();
        const items = (content.items as unknown[]).filter((i): i is PdfTextItem => typeof (i as PdfTextItem).str === "string" && (i as PdfTextItem).str.trim() !== "");
        // group items into visual rows by baseline y, then order by x
        const rows: { y: number; items: PdfTextItem[] }[] = [];
        for (const it of items) {
          const y = it.transform[5]!;
          const row = rows.find((r) => Math.abs(r.y - y) <= 2.5);
          if (row) row.items.push(it);
          else rows.push({ y, items: [it] });
        }
        rows.sort((a, b) => b.y - a.y);
        for (const r of rows) {
          r.items.sort((a, b) => a.transform[4]! - b.transform[4]!);
          const text = r.items.map((i) => i.str.trim()).join(" ").replace(/\s+/g, " ").trim();
          if (text) lines.push({ text, confidence: 1, page: p });
        }
      }
      const chars = lines.reduce((n, l) => n + l.text.length, 0);
      // a scanned PDF has no text layer; this provider does not rasterize pages
      if (chars < 20) throw new ExtractionError("PDF_NO_TEXT", false, "PDF has no text layer");
      return { provider: this.name, lines, pageCount: pdf.numPages, meanConfidence: 1 };
    } finally {
      await closePdf(pdf);
    }
  }
}

/* ---------------- Images: Tesseract (free, offline, Vietnamese model bundled) ---------------- */

type TesseractWorker = Awaited<ReturnType<typeof import("tesseract.js").createWorker>>;

export class TesseractProvider implements ExtractionProvider {
  readonly name = "tesseract-vie";
  private worker: Promise<TesseractWorker> | null = null;
  constructor(private readonly opts: { timeoutMs?: number } = {}) {}

  supports(t: AcceptedType) {
    return t === "image/jpeg" || t === "image/png" || t === "image/webp";
  }

  private getWorker() {
    if (!this.worker) {
      this.worker = (async () => {
        const { createWorker, OEM, PSM } = await import("tesseract.js");
        const require = createRequire(import.meta.url);
        // the traineddata ships inside @tesseract.js-data/vie: no download at runtime
        const langPath = path.join(path.dirname(require.resolve("@tesseract.js-data/vie/package.json")), "4.0.0");
        const w = await createWorker("vie", OEM.LSTM_ONLY, { langPath, gzip: true, cacheMethod: "none" });
        await w.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK, preserve_interword_spaces: "1" });
        return w;
      })();
      this.worker.catch(() => {
        this.worker = null;
      });
    }
    return this.worker;
  }

  async extract(bytes: Uint8Array): Promise<ExtractionOutput> {
    // normalize orientation (EXIF), size and contrast; phone photos are large and uneven
    const img = sharp(bytes, { limitInputPixels: 50_000_000 }).rotate();
    const meta = await img.metadata();
    const width = meta.autoOrient?.width ?? meta.width ?? 0;
    const target = width > 2400 ? 2400 : width < 1200 ? Math.min(width * 2, 2400) : width;
    const prepared = await eraseRuling(await img.resize({ width: target, withoutEnlargement: false }).grayscale().normalize().png().toBuffer());

    const worker = await this.getWorker().catch((e) => {
      throw new ExtractionError("ENGINE_FAILED", true, String((e as Error)?.message ?? e));
    });
    const timeoutMs = this.opts.timeoutMs ?? 120_000;
    let timer: NodeJS.Timeout | undefined;
    const result = await Promise.race([
      worker.recognize(prepared, {}, { blocks: true, text: true }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ExtractionError("TIMEOUT", true, "OCR timed out")), timeoutMs);
      }),
    ])
      .catch(async (e) => {
        // a timed-out page keeps the engine busy and its memory allocated: end it, the next page starts a new one
        if (e instanceof ExtractionError && e.code === "TIMEOUT") void this.close().catch(() => undefined);
        throw e;
      })
      .finally(() => clearTimeout(timer));

    const lines: TextLine[] = [];
    for (const block of result.data.blocks ?? []) {
      for (const para of block.paragraphs) {
        for (const line of para.lines) {
          const text = line.text.replace(/\s+/g, " ").trim();
          if (text) lines.push({ text, confidence: Math.round(line.confidence) / 100, page: 1 });
        }
      }
    }
    if (lines.length === 0) throw new ExtractionError("NO_TEXT", false, "No text found in the image");
    const meanConfidence = Math.round((lines.reduce((s, l) => s + l.confidence, 0) / lines.length) * 1000) / 1000;
    return { provider: this.name, lines, pageCount: 1, meanConfidence };
  }

  async close() {
    const w = this.worker;
    this.worker = null;
    if (w) await (await w).terminate();
  }
}

export function defaultProviders(): ExtractionProvider[] {
  return [new PdfTextProvider(), new TesseractProvider()];
}

/** pdf.js releases its worker/transport via destroy(); the bundled typings only declare cleanup(). */
async function closePdf(pdf: { cleanup(): Promise<unknown> }) {
  const p = pdf as unknown as { destroy?: () => Promise<void> };
  if (typeof p.destroy === "function") await p.destroy();
  else await pdf.cleanup();
}
