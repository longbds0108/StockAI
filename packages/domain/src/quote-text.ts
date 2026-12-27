/**
 * Supplier message or recognized photo text → suggestions for a draft quote. Pure and deterministic.
 *
 * Input is untrusted text. The output only fills in a form: a person checks each price, creates the draft and confirms it.
 * Prices are read in USDC. A price in another currency is never converted and never read as USDC (ADR-008).
 */

import { parseMoneyInput } from "@stockai/shared/currency";
import { foldVi, matchProducts, pickSuggested, suggestUnitsPerUnit, type MatchableProduct } from "./invoice";

export type QuoteTextWarning =
  /** a price in dong, euro … was left out */
  | "OTHER_CURRENCY"
  /** "$" was read as USDC */
  | "DOLLAR_MARK"
  /** the price was for a pack and is divided by the pack size */
  | "PACK_PRICE"
  /** the pack price does not divide evenly, or the pack size is unknown */
  | "PACK_PRICE_UNCLEAR"
  | "NO_PRICE";

export type QuoteTextLine = {
  productId: string;
  /** the line it was read from, so the person can compare */
  text: string;
  unitPriceMinor: string | null;
  moqUnits: number | null;
  leadDays: number | null;
  warnings: QuoteTextWarning[];
};

export type QuoteTextResult = {
  lines: QuoteTextLine[];
  shippingFeeMinor: string | null;
  /** yyyy-mm-dd, or null */
  validUntil: string | null;
  validDays: number | null;
  /** lines with a number whose product was not recognized */
  unmatched: string[];
};

export const QUOTE_TEXT_LIMITS = { chars: 10_000, lines: 200 } as const;

const NUM = String.raw`\d+(?:[.,]\d+)*`;
const PRICE_MARKED = new RegExp(String.raw`(\$\s*)?(${NUM})\s*(usdc|usd|\$)?(?![\w.,]*\d)`, "g");
const OTHER_MONEY = /[₫€£¥₩฿₹]|\b(vnd|eur|gbp|jpy|cny|rmb|krw|thb|sgd|inr|aud|cad|dong|nghin|ngan|trieu)\b|\d\s*(k|d|tr)\b(?!\w)/;
const LEAD = /(?:giao(?: hang)?|deliver(?:y|ed)?|lead ?time|ship(?:s|ped)?)\D{0,20}(\d{1,3})\s*(?:-\s*(\d{1,3})\s*)?(?:ngay|days?)\b|\b(\d{1,3})\s*(?:-\s*(\d{1,3})\s*)?(?:ngay|days?)\b/;
const MOQ = /\b(?:moq|min(?:imum)?(?: order)?(?: qty| quantity)?|toi thieu|it nhat|at least)\b\D{0,12}(\d{1,7})\s*([a-z]+)?/;
const SHIPPING = /\b(phi (?:van chuyen|giao hang|ship|giao)|tien ship|cuoc|ship(?:ping)?(?: fee| cost)?|delivery (?:fee|cost|charge)|freight)\b/;
const FREE = /\b(free|mien phi|0 dong)\b/;
const VALID = /\b(valid|hieu luc|het han|expir\w*|until|den ngay|ap dung den)\b/;
const VALID_DAYS = /(\d{1,3})\s*(?:ngay|days?)\b/;

const isDate = (y: number, m: number, d: number) => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
};

/** 2027-01-15, or 15/01/2027 in day-first regions and 01/15/2027 in the United States. */
function readDate(folded: string, locale: string): string | null {
  const iso = /\b(20\d\d)-(\d{1,2})-(\d{1,2})\b/.exec(folded);
  const slash = /\b(\d{1,2})[/.-](\d{1,2})[/.-](20\d\d)\b/.exec(folded);
  const parts = iso ? [iso[1], iso[2], iso[3]] : slash ? (locale === "en-US" ? [slash[3], slash[1], slash[2]] : [slash[3], slash[2], slash[1]]) : null;
  if (!parts) return null;
  const [y, m, d] = parts.map(Number) as [number, number, number];
  return isDate(y, m, d) ? `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` : null;
}

/** The person's own number style first; a dot as decimal point is the common second choice in chat. */
function readUsdc(text: string, locale: string): bigint | null {
  for (const l of [locale, "en-US", "vi-VN"]) {
    try {
      return parseMoneyInput(text, "USDC", l);
    } catch {
      // not a number in this style
    }
  }
  return null;
}

type Price = { minor: bigint; dollar: boolean; unit: string | null };

/** The price in a line whose quantities and days were already taken out. A marked amount wins over a bare number. */
function readPrice(folded: string, locale: string): Price | null {
  let bare: Price | null = null;
  for (const m of folded.matchAll(PRICE_MARKED)) {
    const at = m.index;
    // part of a word or a size: "a4", "330ml", "1.5l", "x24", "6-pack"
    if (/[a-z0-9.,-]/.test(folded[at - 1] ?? " ")) continue;
    const after = folded.slice(at + m[0].length);
    const mark = m[3];
    if (!mark && !m[1] && /^[a-z%]|^\s*(ml|l|lit|g|gr|kg|cm|mm|m|x)\b|^-/.test(after)) continue;
    const minor = readUsdc(m[2]!, locale);
    if (minor === null || minor <= 0n) continue;
    const price: Price = { minor, dollar: Boolean(m[1]) || mark === "$" || mark === "usd", unit: /^\s*(?:\/|per |moi )\s*([a-z]+)/.exec(after)?.[1] ?? null };
    if (mark || m[1]) return price;
    bare = price; // the last bare number: "Water 500 0.45"
  }
  return bare;
}

export function readQuoteText(input: readonly string[], products: MatchableProduct[], locale: string): QuoteTextResult {
  const out: QuoteTextResult = { lines: [], shippingFeeMinor: null, validUntil: null, validDays: null, unmatched: [] };
  let commonLead: number | null = null;
  const seen = new Set<string>();

  for (const raw of input.slice(0, QUOTE_TEXT_LIMITS.lines)) {
    const text = raw.replace(/\s+/g, " ").trim().slice(0, 300);
    if (!text) continue;
    const folded = foldVi(text);
    const foreign = OTHER_MONEY.test(folded) || OTHER_MONEY.test(text);
    const productId = pickSuggested(matchProducts(text, products));
    const product = products.find((p) => p.id === productId);

    if (!product || seen.has(product.id)) {
      if (VALID.test(folded)) {
        const date = readDate(folded, locale);
        const days = VALID_DAYS.exec(folded);
        if (date || days) {
          out.validUntil ??= date;
          if (!date && days) out.validDays ??= Number(days[1]);
          continue;
        }
      }
      const lead = LEAD.exec(folded);
      if (lead) commonLead ??= Number(lead[2] ?? lead[1] ?? lead[4] ?? lead[3]);
      if (SHIPPING.test(folded)) {
        const rest = folded.replace(LEAD, " ");
        if (FREE.test(rest)) out.shippingFeeMinor ??= "0";
        else if (!foreign) {
          const fee = readPrice(rest, locale);
          if (fee) out.shippingFeeMinor ??= fee.minor.toString();
        }
        continue;
      }
      if (!lead && /\d/.test(text)) out.unmatched.push(text);
      continue;
    }

    seen.add(product.id);
    const warnings: QuoteTextWarning[] = [];
    const moq = MOQ.exec(folded);
    const lead = LEAD.exec(folded.replace(MOQ, " "));
    let moqUnits = moq ? Number(moq[1]) : null;
    if (moq && moqUnits && moq[2]) moqUnits *= suggestUnitsPerUnit(moq[2], product).units;

    let unitPriceMinor: bigint | null = null;
    if (foreign) warnings.push("OTHER_CURRENCY");
    else {
      // codes and the product's own name can hold numbers ("Cola 330", "SKU-12"); they are not prices
      let rest = ` ${folded.replace(MOQ, " ").replace(LEAD, " ")} `;
      for (const known of [product.name, product.sku, product.barcode ?? ""]) {
        const k = foldVi(known);
        if (k) rest = rest.replace(k, " ");
      }
      const price = readPrice(rest, locale);
      if (!price) warnings.push("NO_PRICE");
      else {
        if (price.dollar) warnings.push("DOLLAR_MARK");
        const per = suggestUnitsPerUnit(price.unit, product);
        const packed = price.unit !== null && foldVi(product.baseUnit) !== price.unit;
        if (packed && per.known && price.minor % BigInt(per.units) === 0n) {
          unitPriceMinor = price.minor / BigInt(per.units);
          warnings.push("PACK_PRICE");
        } else if (packed) warnings.push("PACK_PRICE_UNCLEAR");
        else unitPriceMinor = price.minor;
      }
    }
    out.lines.push({
      productId: product.id,
      text,
      unitPriceMinor: unitPriceMinor?.toString() ?? null,
      moqUnits: moqUnits && moqUnits <= 1_000_000 ? moqUnits : null,
      leadDays: lead ? Number(lead[2] ?? lead[1] ?? lead[4] ?? lead[3]) : null,
      warnings,
    });
  }
  // one delivery time for the whole message
  if (commonLead !== null) for (const l of out.lines) l.leadDays ??= commonLead;
  for (const l of out.lines) if (l.leadDays !== null && l.leadDays > 120) l.leadDays = null;
  return out;
}
