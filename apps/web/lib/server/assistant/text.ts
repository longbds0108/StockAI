import { foldVi, INVOICE_UNITS } from "@stockai/domain";

/** Text rules of the assistant: pure functions, no database and no network. */

/** Contact details a person types into a question do not leave the app. */
export function redactContacts(s: string): string {
  return s
    .replace(/[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+/g, "[email]")
    .replace(/(?<!\d)\+\d(?:[\s.()-]{0,2}\d){7,14}(?!\d)/g, "[số điện thoại]")
    .replace(/(?<![\d.])(?:\+?84|0)(?:[\s.-]?\d){8,10}(?!\d)/g, "[số điện thoại]");
}

const COMMON = new Set([
  ...INVOICE_UNITS,
  ..."con hang ban nhap bao nhieu san pham can them nua khong co la cua cho toi minh tuan ngay thang nam nay mai hom qua het ton kho nen dat mua gia tien loai nao vi sao tai ma va hay the duoc trong may dang ve don du lau moi cu xem giup shop cua hang chay cham nhat it nhieu".split(" "),
]);
const words = (s: string) => foldVi(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 2 && !COMMON.has(w));

/** Products whose name or SKU a text mentions, best match first. */
export function mentionedProducts<T extends { name: string; sku: string }>(text: string, products: T[], limit = 6): T[] {
  const asked = new Set(words(text));
  if (asked.size === 0) return [];
  const flat = ` ${foldVi(text)} `;
  return products
    .map((p) => {
      const sku = foldVi(p.sku);
      if (sku.length >= 3 && flat.includes(` ${sku} `)) return { p, score: 2 };
      const own = [...new Set(words(p.name))];
      const hits = own.filter((w) => asked.has(w));
      // "330" alone says a size, not a product
      return { p, score: hits.some((w) => /[a-z]{2}/.test(w)) ? hits.length / own.length + hits.length * 0.1 : 0 };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.p.name.localeCompare(b.p.name, "vi"))
    .slice(0, limit)
    .map((x) => x.p);
}

const NUMBER = /\d+(?:[.,]\d+)*/g;

/** Every way a written number can be read: "8.000" is 8000 in Vietnamese and 8 in JSON. */
function readings(token: string): { value: number; decimals: number }[] {
  const out: { value: number; decimals: number }[] = [];
  const add = (s: string) => {
    if (/^\d+(\.\d+)?$/.test(s)) out.push({ value: Number(s), decimals: s.split(".")[1]?.length ?? 0 });
  };
  if (/^\d{1,3}([.,]\d{3})+$/.test(token)) add(token.replace(/[.,]/g, ""));
  add(token.replace(/\./g, "").replace(",", "."));
  if (!/^\d{1,3}(\.\d{3})+$/.test(token)) add(token);
  return out;
}

/**
 * Numbers in an answer that appear neither in the figures given to the model nor in the question. The page then tells
 * the person to check: a model can miscalculate or invent a quantity. Rounded figures count as found.
 */
export function unsupportedNumbers(answer: string, sources: string[]): string[] {
  const known = sources.flatMap((s) => s.match(NUMBER) ?? []).flatMap((t) => [Number(t), ...readings(t).map((r) => r.value)]).filter(Number.isFinite);
  known.push(7, 14, 30);
  // "1." and "2)" at the start of a line number a list
  const text = answer.replace(/^\s*\d{1,2}[.)]\s/gm, "");
  const bad = (text.match(NUMBER) ?? []).filter(
    (t) => !readings(t).some((r) => known.some((k) => Math.abs(k - r.value) < 1e-9 || Number(k.toFixed(r.decimals)) === r.value)),
  );
  return [...new Set(bad)];
}
