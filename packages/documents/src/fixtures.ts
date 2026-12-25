import sharp from "sharp";

/**
 * SYNTHETIC test documents, generated in code (no real invoices in the repo, spec §16).
 * Every fixture says "SYNTHETIC" in its own content.
 */

export const SYNTHETIC_INVOICE_LINES = [
  "CONG TY TNHH MAU SYNTHETIC",
  "HOA DON BAN HANG (SYNTHETIC - KHONG CO GIA TRI)",
  "So: SYN-0042",
  "Ngay 20/12/2026",
  "STT Ten hang DVT SL Don gia Thanh tien",
  "1 Coca-Cola lon 330ml Thung 2 180.000 360.000",
  "2 Mi Hao Hao tom chua cay Thung 1 95.000 95.000",
  "3 Nuoc suoi Aquafina 500ml Chai 12 4.000 48.000",
  "Tong tien thanh toan: 503.000",
];

/** Vietnamese (with diacritics) version for the image/OCR path. */
export const SYNTHETIC_INVOICE_LINES_VI = [
  "CÔNG TY TNHH MẪU SYNTHETIC",
  "HÓA ĐƠN BÁN HÀNG (SYNTHETIC)",
  "Số: SYN-0042",
  "Ngày 20/12/2026",
  "STT Tên hàng ĐVT SL Đơn giá Thành tiền",
  "1 Coca-Cola lon 330ml Thùng 2 180.000 360.000",
  "2 Mì Hảo Hảo tôm chua cay Thùng 1 95.000 95.000",
  "3 Nước suối Aquafina 500ml Chai 12 4.000 48.000",
  "Tổng tiền thanh toán: 503.000",
];

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");

/** A minimal valid PDF with a real text layer (Helvetica, ASCII), `pages` pages. */
export function makeTextPdf(lines: string[], pages = 1): Uint8Array {
  const objs: string[] = [];
  const pageIds: number[] = [];
  // 1 catalog, 2 pages, 3 font, then per page: page + content
  for (let p = 0; p < pages; p++) pageIds.push(4 + p * 2);
  objs[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objs[2] = `<< /Type /Pages /Kids [${pageIds.map((i) => `${i} 0 R`).join(" ")}] /Count ${pages} >>`;
  objs[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
  for (let p = 0; p < pages; p++) {
    const body = ["BT", "/F1 11 Tf", "14 TL", "40 800 Td", ...lines.map((l) => `(${esc(l)}) Tj T*`), "ET"].join("\n");
    objs[4 + p * 2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + p * 2} 0 R >>`;
    objs[5 + p * 2] = `<< /Length ${Buffer.byteLength(body, "latin1")} >>\nstream\n${body}\nendstream`;
  }
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (let i = 1; i < objs.length; i++) {
    offsets[i] = Buffer.byteLength(out, "latin1");
    out += `${i} 0 obj\n${objs[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objs.length; i++) out += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, "latin1"));
}

/** A PDF page with no text layer (what a scanner produces, minus the image). */
export function makeBlankPdf(): Uint8Array {
  return makeTextPdf([], 1);
}

/** A clean, high-contrast invoice image rendered from SVG text (like a well-lit phone photo). */
export async function makeInvoicePng(lines: string[] = SYNTHETIC_INVOICE_LINES_VI, opts: { width?: number; fontSize?: number } = {}): Promise<Buffer> {
  const fontSize = opts.fontSize ?? 30;
  const width = opts.width ?? 1400;
  const lineH = Math.round(fontSize * 1.7);
  const height = 80 + lines.length * lineH;
  const xmlEsc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
<rect width="100%" height="100%" fill="#ffffff"/>
${lines.map((l, i) => `<text x="40" y="${60 + i * lineH}" font-family="Arial, Helvetica, DejaVu Sans, sans-serif" font-size="${fontSize}" fill="#111111">${xmlEsc(l)}</text>`).join("\n")}
</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

export const SYNTHETIC_TABLE_ROWS = [
  ["Tên hàng", "ĐVT", "SL", "Đơn giá", "Thành tiền"],
  ["Coca-Cola lon 330ml", "lon", "24", "8.000", "192.000"],
  ["Mì Hảo Hảo tôm chua cay", "gói", "30", "4.000", "120.000"],
  ["Nước suối Lavie 500ml", "thùng", "5", "90.000", "450.000"],
  ["Dầu ăn Tường An 1L", "chai", "6", "45.000", "270.000"],
];

/** An invoice with a table, with or without borders, optionally tilted like a hand-held photo. */
export async function makeTableInvoicePng(opts: { border?: number; fontSize?: number; tilt?: number; width?: number } = {}): Promise<Buffer> {
  const { border = 2, fontSize = 24, tilt = 0, width = 1400 } = opts;
  const xs = [40, 0.46, 0.57, 0.66, 0.81, 1].map((v) => (v === 40 ? 40 : Math.round(40 + v * (width - 80))));
  const rowH = Math.round(fontSize * 2.1);
  const top = 260;
  const bottom = top + SYNTHETIC_TABLE_ROWS.length * rowH;
  const t = (x: number, y: number, s: string) => `<text x="${x}" y="${y}" font-family="Arial, Helvetica, DejaVu Sans, sans-serif" font-size="${fontSize}" fill="#111111">${s}</text>`;
  const line = (x1: number, y1: number, x2: number, y2: number) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#222222" stroke-width="${border}"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${bottom + 120}"><rect width="100%" height="100%" fill="#ffffff"/>
${["Nhà cung cấp: Công ty Mẫu SYNTHETIC", "Số hóa đơn: SYN-0043", "Ngày: 25/12/2026"].map((s, i) => t(40, 60 + i * 60, s)).join("")}
${SYNTHETIC_TABLE_ROWS.map((r, y) => r.map((c, x) => t(xs[x]! + 14, top + y * rowH + Math.round(rowH * 0.66), c)).join("")).join("")}
${border > 0 ? xs.map((x) => line(x, top, x, bottom)).join("") + Array.from({ length: SYNTHETIC_TABLE_ROWS.length + 1 }, (_, i) => line(40, top + i * rowH, width - 40, top + i * rowH)).join("") : ""}
${t(40, bottom + 70, "Tổng cộng: 1.032.000")}</svg>`;
  return sharp(Buffer.from(svg)).rotate(tilt, { background: "#ffffff" }).png().toBuffer();
}
