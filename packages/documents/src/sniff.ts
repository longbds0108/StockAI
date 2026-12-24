import sharp from "sharp";
import { getDocumentProxy } from "unpdf";

/** Spec §4: jpg/png/pdf, 10 MB, 10 pages. WEBP is accepted because phone browsers produce it. */
export const DOCUMENT_LIMITS = {
  maxBytes: 10 * 1024 * 1024,
  maxPages: 10,
  maxSide: 12_000,
  maxPixels: 50_000_000,
} as const;

export type AcceptedType = "image/jpeg" | "image/png" | "image/webp" | "application/pdf";

export type FileInspection =
  | { ok: true; contentType: AcceptedType; width: number | null; height: number | null; pageCount: number | null }
  | { ok: false; reason: "EMPTY" | "TOO_LARGE" | "UNSUPPORTED_TYPE" | "HEIC_UNSUPPORTED" | "CORRUPT" | "TOO_MANY_PAGES" | "IMAGE_TOO_LARGE" | "ENCRYPTED_PDF" };

/** Type from the bytes only; the file name and the browser's MIME type are not trusted. */
export function sniffType(b: Uint8Array): AcceptedType | "heic" | null {
  const at = (i: number, ...xs: number[]) => xs.every((x, k) => b[i + k] === x);
  if (b.length >= 3 && at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (b.length >= 8 && at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (b.length >= 12 && at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  if (b.length >= 5 && at(0, 0x25, 0x50, 0x44, 0x46, 0x2d)) return "application/pdf";
  if (b.length >= 12 && at(4, 0x66, 0x74, 0x79, 0x70)) {
    const brand = String.fromCharCode(...b.slice(8, 12));
    if (/^(heic|heix|hevc|mif1|msf1|heim|heis)$/.test(brand)) return "heic";
  }
  return null;
}

export async function inspectFile(bytes: Uint8Array): Promise<FileInspection> {
  if (bytes.length === 0) return { ok: false, reason: "EMPTY" };
  if (bytes.length > DOCUMENT_LIMITS.maxBytes) return { ok: false, reason: "TOO_LARGE" };
  const type = sniffType(bytes);
  if (type === "heic") return { ok: false, reason: "HEIC_UNSUPPORTED" };
  if (!type) return { ok: false, reason: "UNSUPPORTED_TYPE" };

  if (type === "application/pdf") {
    try {
      // copy: pdf.js may transfer/detach the buffer it is given
      const pdf = await getDocumentProxy(new Uint8Array(bytes));
      const pages = pdf.numPages;
      await closePdf(pdf);
      if (pages < 1) return { ok: false, reason: "CORRUPT" };
      if (pages > DOCUMENT_LIMITS.maxPages) return { ok: false, reason: "TOO_MANY_PAGES" };
      return { ok: true, contentType: type, width: null, height: null, pageCount: pages };
    } catch (err) {
      if (/password/i.test(String((err as Error)?.name ?? "") + String((err as Error)?.message ?? ""))) return { ok: false, reason: "ENCRYPTED_PDF" };
      return { ok: false, reason: "CORRUPT" };
    }
  }

  try {
    // limitInputPixels guards decompression bombs before any decode
    const meta = await sharp(bytes, { limitInputPixels: DOCUMENT_LIMITS.maxPixels }).metadata();
    const expected = { "image/jpeg": "jpeg", "image/png": "png", "image/webp": "webp" }[type];
    if (meta.format !== expected || !meta.width || !meta.height) return { ok: false, reason: "CORRUPT" };
    if (meta.width > DOCUMENT_LIMITS.maxSide || meta.height > DOCUMENT_LIMITS.maxSide || meta.width * meta.height > DOCUMENT_LIMITS.maxPixels) {
      return { ok: false, reason: "IMAGE_TOO_LARGE" };
    }
    return { ok: true, contentType: type, width: meta.width, height: meta.height, pageCount: 1 };
  } catch (err) {
    if (/pixel limit/i.test(String((err as Error)?.message))) return { ok: false, reason: "IMAGE_TOO_LARGE" };
    return { ok: false, reason: "CORRUPT" };
  }
}

/** pdf.js releases its worker/transport via destroy(); the bundled typings only declare cleanup(). */
async function closePdf(pdf: { cleanup(): Promise<unknown> }) {
  const p = pdf as unknown as { destroy?: () => Promise<void> };
  if (typeof p.destroy === "function") await p.destroy();
  else await pdf.cleanup();
}
