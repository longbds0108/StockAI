/**
 * Deterministic invoice text → draft parser (spec §4 extraction contract). Pure; no I/O.
 *
 * Input is untrusted text from OCR or a PDF text layer, one entry per visual line with the
 * recognizer's confidence (0..1; 1 for a PDF text layer). The output is a DRAFT a person must
 * review: it never touches stock. Confidence is a heuristic (recognizer confidence × arithmetic
 * checks), not a probability of correctness.
 */

import { type CurrencyCode, CURRENCIES, LEGACY_CURRENCY } from "@stockai/shared/currency";

export type TextLine = { text: string; confidence: number; page?: number };

export type InvoiceDraftLine = {
  rawName: string;
  qty: number;
  unit: string | null;
  /** minor units of the invoice's currency, as digit strings (money is never a float) */
  unitCostMinor: string | null;
  lineTotalMinor: string | null;
  /** where in the document this came from, e.g. "trang 1, dòng 12" */
  evidence: string;
  confidence: number;
  warnings: InvoiceWarning[];
};

export type InvoiceWarning =
  | "ARITHMETIC_MISMATCH"
  | "PRICE_INFERRED"
  | "LOW_OCR_CONFIDENCE"
  | "DECIMAL_QTY"
  | "NO_LINES"
  | "NO_TOTAL"
  | "TOTAL_MISMATCH"
  | "NO_SUPPLIER"
  | "NO_DATE"
  /** no currency mark on the document: the store's usual currency was assumed */
  | "CURRENCY_ASSUMED";

export type InvoiceDraft = {
  documentType: "INVOICE";
  supplierName: string | null;
  invoiceNumber: string | null;
  documentDate: string | null;
  currency: CurrencyCode;
  lines: InvoiceDraftLine[];
  shippingFeeMinor: string | null;
  totalMinor: string | null;
  warnings: InvoiceWarning[];
  confidence: number;
};

/** Lowercase, no Vietnamese diacritics, single spaces. */
export function foldVi(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export const INVOICE_UNITS = [
  "thung", "loc", "hop", "chai", "lon", "goi", "bich", "kg", "g", "gr", "cai", "tui", "ket", "bao", "vi", "can", "hu", "lo",
  "cay", "day", "chiec", "qua", "bo", "cuon", "ram", "tep", "khay", "binh", "xau", "block", "pack", "lit", "l", "ml", "hop.", "tuyp", "chuc", "doi",
] as const;
const UNIT_SET = new Set<string>(INVOICE_UNITS);
/** units that usually mean "a pack of the base unit" */
const PACK_UNITS = new Set(["carton", "cartons", "ctn", "case", "cases", "packs", "crate", "thung", "loc", "ket", "bao", "khay", "block", "pack", "chuc"]);

const SKIP_LINE = /\b(tong|cong tien|cong hang|thue|vat|chiet khau|giam gia|thanh toan|so tien|bang chu|tien hang|con lai|tra truoc|da tra|tien mat|chuyen khoan|ngay|so tai khoan|stk|dien thoai|dia chi|mst|ma so thue)\b/;
const SHIPPING_LINE = /\b(phi van chuyen|phi giao hang|phi ship|tien ship|cuoc van chuyen)\b/;
const TOTAL_LINE = /\b(tong cong|tong tien thanh toan|tong thanh toan|tong so tien thanh toan|tong tien|tong cong tien hang|cong tien hang|thanh tien)\b/;

/** "180.000", "180,000", "180000", "1.800.000đ", "₫180.000", "12" → integer; "1,5" → 1.5 (only small decimals). */
export function parseViNumber(token: string): number | null {
  const t = token.replace(/(vnd|vnđ|đ|₫|d)$/i, "").replace(/^₫/, "").trim();
  if (!t) return null;
  if (/^\d{1,3}([.,]\d{3})+$/.test(t)) return Number(t.replace(/[.,]/g, ""));
  if (/^\d+$/.test(t)) return t.length > 15 ? null : Number(t);
  if (/^\d{1,4}[.,]\d{1,2}$/.test(t)) return Number(t.replace(",", "."));
  return null;
}

/** How numbers look on one invoice. VND keeps the rules used since M1; other currencies have decimals. */
type NumberFormat = { parse: (token: string) => number | null; vi: boolean; minPrice: number; minAmount: number; units: Set<string> };

const EN_UNITS = ["pc", "pcs", "piece", "pieces", "can", "cans", "bottle", "bottles", "btl", "box", "boxes", "carton", "cartons", "ctn", "case", "cases", "pack", "packs", "bag", "bags", "crate", "roll", "rolls", "jar", "tube", "lb", "lbs", "oz", "kg", "g", "l", "ml"];
/** English words of lines that are not items. The Vietnamese lists below apply to every document. */
const EN_SKIP = /\b(sub ?total|total|tax|vat|gst|discount|amount due|balance|paid|change|date|phone|tel|address|bank|account|page|terms)\b/;
const EN_SHIPPING = /\b(shipping|delivery fee|delivery charge|freight|postage)\b/;
const EN_TOTAL = /\b(grand total|total due|amount due|invoice total|total|subtotal|sub total)\b/;
const EN_PAYABLE = /\b(grand total|total due|amount due|invoice total)\b/;

const MARK = /^(usdc|usd|us\$|s\$|sgd|eur|thb|jpy|\$|€|฿|¥|￥)|(usdc|usd|sgd|eur|thb|jpy|\$|€|฿|¥|￥)$/gi;
/** "1,234.50", "1.234,50", "$12.5", "1,234" → number. Two different separators, or one followed by 1–2 digits, mark decimals. */
export function parseAmountToken(token: string, currency: CurrencyCode): number | null {
  const t = token.trim().replace(MARK, "").trim();
  const digits = CURRENCIES[currency].minorDigits;
  if (/^\d{1,15}$/.test(t)) return Number(t);
  if (/^\d{1,3}(,\d{3})+$/.test(t)) return Number(t.replace(/,/g, ""));
  // "1.234" is 1234 on a European invoice, but a six-decimal coin can really be 1.234
  if (digits !== 6 && /^\d{1,3}(\.\d{3})+$/.test(t)) return Number(t.replace(/\./g, ""));
  const frac = Math.max(digits, 2);
  let m = new RegExp(`^(\\d{1,3}(?:,\\d{3})+|\\d{1,12})\\.(\\d{1,${frac}})$`).exec(t);
  if (m) return Number(`${m[1]!.replace(/,/g, "")}.${m[2]}`);
  m = new RegExp(`^(\\d{1,3}(?:\\.\\d{3})+|\\d{1,12}),(\\d{1,${Math.min(frac, 2)}})$`).exec(t);
  return m ? Number(`${m[1]!.replace(/\./g, "")}.${m[2]}`) : null;
}

const MARKS: [CurrencyCode, RegExp][] = [
  ["VND", /vnđ|\bvnd\b|₫|\dđ(?![a-zà-ỹ])|đồng/giu],
  ["USDC", /\busdc\b/gi],
  ["USD", /\busd\b|us\$/gi],
  ["EUR", /\beur\b|€/gi],
  ["SGD", /\bsgd\b|(?<![a-z])s\$/gi],
  ["THB", /\bthb\b|฿|บาท/gi],
  ["JPY", /\bjpy\b|[¥￥]|円/gi],
];

/** The currency named on the document, or null. Vietnamese wording counts as VND when no currency is written. */
export function detectCurrency(lines: readonly { text: string }[], fallback: CurrencyCode): CurrencyCode | null {
  const text = lines.map((l) => l.text).join("\n");
  const counts = new Map(MARKS.map(([c, re]) => [c, text.match(re)?.length ?? 0]));
  // a bare "$" belongs to the store's own dollar when it has one
  const bare = text.match(/(?<![a-z])\$/gi)?.length ?? 0;
  const dollar: CurrencyCode = fallback === "SGD" ? "SGD" : "USD";
  counts.set(dollar, (counts.get(dollar) ?? 0) + bare);
  const ranked = [...counts].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  if (ranked.length && (ranked.length === 1 || ranked[0]![1] > ranked[1]![1])) return ranked[0]![0];
  return isVietnamese(lines) ? LEGACY_CURRENCY : null;
}
const VI_WORDS = /\b(hoa don|phieu giao hang|phieu xuat|tong cong|thanh tien|don gia|so luong|don vi ban|nha cung cap|nguoi mua|cong tien hang|tong tien)\b/;
const isVietnamese = (lines: readonly { text: string }[]) => lines.some((l) => VI_WORDS.test(foldVi(l.text)));

function arithmeticOk(qty: number, price: number, amount: number) {
  return Math.abs(qty * price - amount) <= Math.max(1, amount * 0.01);
}

type ItemParse = { name: string; qty: number; unit: string | null; price: number | null; amount: number | null; inferred: boolean };

/** One table row: [STT] name [unit] qty [unit] price amount. Returns null if it is not an item row. */
export function parseItemLine(text: string, fmt: NumberFormat = VI_FORMAT): ItemParse | null {
  const clean = text.replace(/[|¦[\]]/g, " ").replace(/\s+/g, " ").trim();
  const folded = foldVi(clean);
  if (!clean || SKIP_LINE.test(folded) || SHIPPING_LINE.test(folded)) return null;
  if (!fmt.vi && (EN_SKIP.test(folded) || EN_SHIPPING.test(folded))) return null;
  const tokens = clean.split(" ");

  const nums: number[] = [];
  let i = tokens.length - 1;
  while (i >= 0 && nums.length < 3) {
    const v = fmt.parse(tokens[i]!);
    if (v === null) break;
    nums.unshift(v);
    i--;
  }
  let qty: number | null = null;
  let unit: string | null = null;
  let price: number | null = null;
  let amount: number | null = null;
  let inferred = false;

  if (nums.length === 3) {
    [qty, price, amount] = nums as [number, number, number];
  } else if (nums.length === 2 && i >= 1 && fmt.units.has(foldVi(tokens[i]!)) && fmt.parse(tokens[i - 1]!) !== null) {
    // "... 5 thùng 180.000 900.000"
    unit = tokens[i]!;
    qty = fmt.parse(tokens[i - 1]!)!;
    [price, amount] = nums as [number, number];
    i -= 2;
  } else if (nums.length === 2) {
    // "... 3 45.000": qty and amount only; price inferred, lower confidence
    const [q, a] = nums as [number, number];
    if (q > 0 && q <= 10_000 && a >= fmt.minAmount && (fmt.vi ? Number.isInteger(a / q) : false)) {
      qty = q;
      amount = a;
      price = a / q;
      inferred = true;
    } else return null;
  } else return null;

  if (!qty || qty <= 0 || qty > 1_000_000) return null;
  // unit right before the numbers: "... thùng 5 180.000 900.000"
  if (!unit && i >= 0 && fmt.units.has(foldVi(tokens[i]!))) {
    unit = tokens[i]!;
    i--;
  }
  let start = 0;
  // leading row number (STT), e.g. "1" or "1."
  if (tokens.length > 0 && /^\d{1,3}[.)]?$/.test(tokens[0]!) && i > 0) start = 1;
  const name = tokens.slice(start, i + 1).join(" ").replace(/^[-–:.\s]+|[-–:\s]+$/g, "");
  if ((name.match(/\p{L}/gu) ?? []).length < 2) return null;
  // money columns must look like money, not dimensions like "330ml 24"
  if (price !== null && price < fmt.minPrice) return null;
  // small amounts give no such hint, so three numbers are an item row only when they multiply
  if (!fmt.vi && (price === null || amount === null || !arithmeticOk(qty, price, amount))) return null;
  return { name, qty, unit, price, amount, inferred };
}

const VI_FORMAT: NumberFormat = { parse: parseViNumber, vi: true, minPrice: 100, minAmount: 1000, units: UNIT_SET };
function formatFor(currency: CurrencyCode): NumberFormat {
  if (currency === LEGACY_CURRENCY) return VI_FORMAT;
  return { parse: (t) => parseAmountToken(t, currency), vi: false, minPrice: 0, minAmount: 0, units: new Set([...UNIT_SET, ...EN_UNITS]) };
}

function lastNumberIn(text: string, fmt: NumberFormat): number | null {
  const tokens = text.replace(/[|:]/g, " ").split(/\s+/).reverse();
  for (const t of tokens) {
    const v = fmt.parse(t);
    if (v !== null && (fmt.vi ? Number.isInteger(v) && v >= 1000 : v > 0)) return v;
  }
  return null;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** `monthFirst`: 03/04/2027 is 4 March (United States) instead of 3 April. */
function findDate(text: string, monthFirst = false): string | null {
  const f = foldVi(text);
  let m = /ngay\s*(\d{1,2})\s*thang\s*(\d{1,2})\s*nam\s*(\d{4})/.exec(f);
  if (!m) m = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/.exec(f);
  let [d, mo, y] = m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
  if (m && monthFirst && !/ngay/.test(f)) [d, mo] = [mo, d];
  if (!m && (m = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(f))) [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (!m && (m = /\b(\d{1,2}) ([a-z]{3})[a-z]*\.?,? (\d{4})\b/.exec(f))) [d, mo, y] = [Number(m[1]), MONTHS.indexOf(m[2]!) + 1, Number(m[3])];
  if (!m && (m = /\b([a-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})\b/.exec(f))) [d, mo, y] = [Number(m[2]), MONTHS.indexOf(m[1]!) + 1, Number(m[3])];
  if (!m || mo < 1) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCDate() !== d || dt.getUTCMonth() !== mo - 1 || y < 2000 || y > 2100) return null;
  return dt.toISOString().slice(0, 10);
}

export type InvoiceParseOptions = {
  /** used when the document names no currency; the draft then carries CURRENCY_ASSUMED */
  defaultCurrency?: CurrencyCode;
  monthFirst?: boolean;
};

export function parseInvoiceText(lines: TextLine[], opts: InvoiceParseOptions = {}): InvoiceDraft {
  const fallback = opts.defaultCurrency ?? LEGACY_CURRENCY;
  const detected = detectCurrency(lines, fallback);
  const currency = detected ?? fallback;
  const fmt = formatFor(currency);
  const minor = (v: number) => String(Math.round(v * 10 ** CURRENCIES[currency].minorDigits));
  const items: InvoiceDraftLine[] = [];
  let supplierName: string | null = null;
  let invoiceNumber: string | null = null;
  let documentDate: string | null = null;
  let total: number | null = null;
  let totalIsPayable = false;
  let shipping: number | null = null;

  lines.forEach((l, idx) => {
    const text = l.text.trim();
    if (!text) return;
    const folded = foldVi(text);
    const where = `${l.page ? `trang ${l.page}, ` : ""}dòng ${idx + 1}`;

    if (!supplierName) {
      const m = /^(?:don vi ban(?: hang)?|nguoi ban|nha cung cap|ncc|ben ban|supplier|seller|vendor|sold by)\s*:\s*(.+)$/.exec(folded);
      if (m) supplierName = text.slice(text.length - m[1]!.length).trim();
    }
    if (!invoiceNumber) {
      const m = /\bso(?:\s*(?:hoa don|hd|phieu|chung tu))?\s*[:#]\s*([a-z0-9][a-z0-9\-/]{1,30})/i.exec(folded);
      if (m) invoiceNumber = m[1]!.toUpperCase();
      else if (!fmt.vi) {
        const en = /\binvoice\s*(?:no\.?|number|#)?\s*[:#]?\s*([a-z0-9-]*\d[a-z0-9\-/]{0,30})/.exec(folded);
        if (en) invoiceNumber = en[1]!.toUpperCase();
      }
    }
    if (!documentDate) documentDate = findDate(text, opts.monthFirst);

    if (!fmt.vi && EN_SHIPPING.test(folded)) {
      shipping = lastNumberIn(text, fmt);
      return;
    }
    if (TOTAL_LINE.test(folded) || (!fmt.vi && EN_TOTAL.test(folded))) {
      const v = lastNumberIn(text, fmt);
      const payable = /thanh toan/.test(folded) || (!fmt.vi && EN_PAYABLE.test(folded));
      // prefer the "payable" total over a goods subtotal; otherwise keep the last one seen
      if (v !== null && (payable || !totalIsPayable)) {
        total = v;
        totalIsPayable = payable;
      }
      return;
    }
    if (SHIPPING_LINE.test(folded)) {
      shipping = lastNumberIn(text, fmt);
      return;
    }

    const item = parseItemLine(text, fmt);
    if (!item) return;
    const warnings: InvoiceWarning[] = [];
    let factor = 1;
    if (item.inferred) {
      warnings.push("PRICE_INFERRED");
      factor *= 0.6;
    } else if (item.price !== null && item.amount !== null && !arithmeticOk(item.qty, item.price, item.amount)) {
      warnings.push("ARITHMETIC_MISMATCH");
      factor *= 0.5;
    }
    if (!Number.isInteger(item.qty)) {
      warnings.push("DECIMAL_QTY");
      factor *= 0.8;
    }
    if (l.confidence < 0.6) warnings.push("LOW_OCR_CONFIDENCE");
    items.push({
      rawName: item.name,
      qty: item.qty,
      unit: item.unit,
      unitCostMinor: item.price === null ? null : minor(item.price),
      lineTotalMinor: item.amount === null ? null : minor(item.amount),
      evidence: where,
      confidence: round3(clamp01(l.confidence) * factor),
      warnings,
    });
  });

  // supplier fallback: a business-looking line near the top
  if (!supplierName) {
    const top = lines.slice(0, 8).find((l) => /\b(cong ty|cty|npp|nha phan phoi|dai ly|cua hang|tap hoa|hkd|ho kinh doanh)\b/.test(foldVi(l.text)));
    if (top) supplierName = top.text.trim().slice(0, 160);
  }

  const warnings: InvoiceWarning[] = [];
  if (items.length === 0) warnings.push("NO_LINES");
  if (total === null) warnings.push("NO_TOTAL");
  if (!supplierName) warnings.push("NO_SUPPLIER");
  if (!documentDate) warnings.push("NO_DATE");
  if (!detected && fallback !== LEGACY_CURRENCY) warnings.push("CURRENCY_ASSUMED");
  const totalMinor = total === null ? null : minor(total);
  const shippingMinor = shipping === null ? null : minor(shipping);
  let docFactor = 1;
  if (total !== null && items.length > 0) {
    const sum = items.reduce((s, x) => s + Number(x.lineTotalMinor ?? 0), 0) + Number(shippingMinor ?? 0);
    if (Math.abs(sum - Number(totalMinor)) > Math.max(1, Number(totalMinor) * 0.01)) {
      warnings.push("TOTAL_MISMATCH");
      docFactor = 0.8;
    }
  }
  const mean = items.length ? items.reduce((s, x) => s + x.confidence, 0) / items.length : 0;
  return {
    documentType: "INVOICE",
    supplierName,
    invoiceNumber,
    documentDate,
    currency,
    lines: items,
    shippingFeeMinor: shippingMinor,
    totalMinor,
    warnings,
    confidence: round3(mean * docFactor),
  };
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, Number.isFinite(n) ? n : 0));
const round3 = (n: number) => Math.round(n * 1000) / 1000;

/* ---------------- product matching ---------------- */

export type MatchableProduct = { id: string; name: string; sku: string; barcode: string | null; baseUnit: string; packSize: number };
export type ProductCandidate = { productId: string; score: number; reason: "BARCODE" | "SKU" | "NAME" };

function trigrams(s: string): Set<string> {
  const t = ` ${s} `;
  const out = new Set<string>();
  for (let i = 0; i < t.length - 2; i++) out.add(t.slice(i, i + 3));
  return out;
}

function nameKey(s: string) {
  return foldVi(s).replace(/[^a-z0-9]+/g, " ").trim();
}

/** Similarity 0..1 of two product names (diacritics-insensitive): max of trigram Dice and token overlap. */
export function nameSimilarity(a: string, b: string): number {
  const ka = nameKey(a);
  const kb = nameKey(b);
  if (!ka || !kb) return 0;
  if (ka === kb) return 1;
  const ta = trigrams(ka);
  const tb = trigrams(kb);
  let inter = 0;
  for (const g of ta) if (tb.has(g)) inter++;
  const dice = (2 * inter) / (ta.size + tb.size);
  const wa = new Set(ka.split(" "));
  const wb = new Set(kb.split(" "));
  let common = 0;
  for (const w of wa) if (wb.has(w)) common++;
  const overlap = common / Math.min(wa.size, wb.size);
  return round3(Math.max(dice, overlap * 0.9));
}

/** Up to `limit` candidates with score ≥ 0.35, best first. A code match (barcode/SKU in the text) scores 1. */
export function matchProducts(rawName: string, products: MatchableProduct[], limit = 3): ProductCandidate[] {
  const tokens = new Set(rawName.toUpperCase().split(/[^A-Z0-9._-]+/).filter(Boolean));
  const out: ProductCandidate[] = [];
  for (const p of products) {
    if (p.barcode && tokens.has(p.barcode.toUpperCase())) out.push({ productId: p.id, score: 1, reason: "BARCODE" });
    else if (tokens.has(p.sku.toUpperCase())) out.push({ productId: p.id, score: 1, reason: "SKU" });
    else {
      const score = nameSimilarity(rawName, p.name);
      if (score >= 0.35) out.push({ productId: p.id, score, reason: "NAME" });
    }
  }
  return out.sort((x, y) => y.score - x.score || x.productId.localeCompare(y.productId)).slice(0, limit);
}

/** A confident match is suggested pre-selected; the person still confirms every line. */
export function pickSuggested(candidates: ProductCandidate[]): string | null {
  const [a, b] = candidates;
  if (!a) return null;
  if (a.reason !== "NAME") return a.productId;
  return a.score >= 0.6 && (!b || a.score - b.score >= 0.1) ? a.productId : null;
}

/** Base units per invoice unit: 1 if the invoice unit is the product's own unit, its pack size for "thùng/lốc/…". */
export function suggestUnitsPerUnit(invoiceUnit: string | null, product: MatchableProduct): { units: number; known: boolean } {
  if (!invoiceUnit) return { units: 1, known: false };
  const u = foldVi(invoiceUnit).replace(/\.$/, "");
  if (u === foldVi(product.baseUnit)) return { units: 1, known: true };
  if (PACK_UNITS.has(u)) return { units: product.packSize, known: product.packSize > 1 };
  return { units: 1, known: false };
}
