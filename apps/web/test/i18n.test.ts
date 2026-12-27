import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { analyzeProduct, demandPattern, METHOD_LABEL, FLAG_TEXT, type ProductInput } from "@stockai/forecast";
import { describe, expect, it } from "vitest";
import { CATALOGS, makeI18n, regionOf, translate } from "@/lib/i18n/core";
import { englishStoredText } from "@/lib/i18n/stored-text";
import * as labels from "@/lib/i18n/labels";
import * as chain from "@/lib/i18n/chain";
import * as forecast from "@/lib/i18n/forecast";
import * as procurement from "@/lib/i18n/procurement";

const root = path.resolve(import.meta.dirname, "..");
const VIETNAMESE = /[àáảãạăắằẳẵặâấầẩẫậđèéẻẽẹêếềểễệìíỉĩịòóỏõọôốồổỗộơớờởỡợùúủũụưứừửữựỳýỷỹỵ]/i;
const files = (dir: string): string[] => readdirSync(path.join(root, dir), { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f)).map((f) => path.join(dir, f));

describe("message catalogs", () => {
  const { en, vi } = CATALOGS;
  const holes = (s: string) => [...new Set([...s.matchAll(/\{(\w+)(?:\|[^|{}]*\|[^|{}]*)?\}/g)].map((m) => m[1]!))].sort();

  it("both languages have the same keys and the same placeholders", () => {
    expect(Object.keys(vi).sort()).toEqual(Object.keys(en).sort());
    for (const k of Object.keys(en) as (keyof typeof en)[]) {
      expect(en[k], k).not.toBe("");
      expect(holes(vi[k]), k).toEqual(holes(en[k]));
      // "Café", and the Vietnamese CSV column names this text quotes, are meant to be there
      expect(VIETNAMESE.test(en[k].replace(/Café|“Tên sản phẩm”|“Tồn đầu”/g, "")), `${k}: ${en[k]}`).toBe(false);
    }
  });

  it("every key used in the code exists, and a text with placeholders gets values", () => {
    const missing: string[] = [];
    const bare: string[] = [];
    const namespaces = [...new Set(Object.keys(en).map((k) => k.split(".")[0]))].join("|");
    for (const f of [...files("app"), ...files("components"), ...files("lib")]) {
      if (/marketing/.test(f)) continue;
      const s = readFileSync(path.join(root, f), "utf8");
      for (const m of s.matchAll(new RegExp(`"((?:${namespaces})\\.[A-Za-z_][\\w.]*)"`, "g"))) {
        const key = m[1]!;
        // permissions ("store.read"), audit actions and data attributes share the same shape
        if (!(key in en) && s.slice(Math.max(0, m.index - 2), m.index) === "t(") missing.push(`${f}: ${key}`);
        if (key in en && holes(en[key as keyof typeof en]).length && s.slice(m.index - 2, m.index) === "t(" && s[m.index + m[0].length] === ")") bare.push(`${f}: ${key}`);
      }
    }
    expect(missing).toEqual([]);
    expect(bare).toEqual([]);
  });

  it("every label table points at existing keys", () => {
    for (const [name, table] of Object.entries({ ...labels, ...chain, ...forecast, ...procurement })) {
      if (typeof table === "string") expect(table in en, name).toBe(true);
      if (typeof table !== "object" || !/LABEL|TEXT/.test(name)) continue;
      for (const [code, key] of Object.entries(table)) expect(key in en, `${name}.${code} = ${key}`).toBe(true);
    }
  });

  it("a label table is always read through t(): its values are keys, not text", () => {
    const tables = Object.entries({ ...labels, ...chain, ...forecast, ...procurement }).filter(([n, v]) => /_(LABEL|TEXT|NOTE)$/.test(n) && v).map(([n]) => n).join("|");
    const raw: string[] = [];
    for (const f of [...files("app"), ...files("components")]) {
      const s = readFileSync(path.join(root, f), "utf8");
      for (const m of s.matchAll(new RegExp(`\\b(?:${tables})\\b(?=([[.)]?)([\\s\\S]{0,160}))`, "g"))) {
        const line = s.slice(s.lastIndexOf("\n", m.index) + 1, m.index);
        const listed = /Object\.(?:entries|values|keys)\($/.test(line) && /\bt\(/.test(m[2]!);
        const lookup = /\bt\((?:\([^()]*\)\s*)?$/.test(line);
        const check = m[2]!.startsWith(":") || /(?:typeof |&& |\bin )$/.test(line) || /^\[[^\]]+\] [?&]/.test(m[2]!);
        if (!listed && !lookup && !check && !/^\s*import\b/.test(line)) raw.push(`${f}: ${(line + m[0]).trim().slice(-90)}`);
      }
    }
    expect(raw).toEqual([]);
  });

  it("no Vietnamese text is left in the screens", () => {
    const left: string[] = [];
    for (const f of [...files("app"), ...files("components")]) {
      if (/marketing/.test(f) || !f.endsWith(".tsx")) continue;
      readFileSync(path.join(root, f), "utf8").split("\n").forEach((line, i) => {
        if (VIETNAMESE.test(line.replace(/\/\/.*|\/\*.*?\*\/|^\s*\*.*/g, "")) && !line.includes('vi: "Tiếng Việt"')) left.push(`${f}:${i + 1} ${line.trim().slice(0, 80)}`);
      });
    }
    expect(left).toEqual([]);
  });
});

describe("formats", () => {
  it("English counts one and many; Vietnamese has one form", () => {
    expect(translate("en", "common.days", { leadDays: 1 })).toBe("1 day");
    expect(translate("en", "common.days", { leadDays: "12" })).toBe("12 days");
    expect(translate("vi", "common.days", { leadDays: 1 })).toBe("1 ngày");
  });

  const store = { locale: "vi-VN", country: "VN", timezone: "Asia/Ho_Chi_Minh", currency: "VND", unitSystem: "METRIC" };
  it("dates and amounts follow the store's region, words follow the reader", () => {
    const vi = makeI18n(regionOf(store, "vi"));
    const us = makeI18n(regionOf({ locale: "en-US", country: "US", timezone: "America/New_York", currency: "USD", unitSystem: "US" }, "en"));
    expect(vi.fmt.day("2026-12-25")).toBe("25/12/2026");
    expect(us.fmt.day("2026-12-25")).toBe("12/25/2026");
    expect(vi.fmt.dateTime("2026-12-25T18:30:00Z")).toContain("26/12/26");
    expect(us.fmt.dateTime("2026-12-25T18:30:00Z")).toContain("1:30");
    expect(vi.fmt.parseMoney("10.000", "VND")).toBe("10000");
    expect(us.fmt.parseMoney("10.000", "VND")).toBeNull();
    expect(vi.t("no.such.key")).toBe("no.such.key");
  });
});

describe("stored Vietnamese explanations in English", () => {
  const asOf = "2026-12-20";
  const day = (n: number) => new Date(Date.parse(`${asOf}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
  const rows = (n: number, f: (i: number) => number, source = "MANUAL") => Array.from({ length: n }, (_, i) => ({ date: day(n - i), qty: f(i), source, stockoutFlag: false, version: 1, provenance: "test" }));
  const base = {
    productId: "p", name: "P", baseUnit: "lon", asOf, onHand: 20, lastCountedAt: day(2), leadDays: 3, reviewDays: 7, safetyStock: 5, moq: null, packSize: 1,
    estimatedDailySales: null, unitCostMinor: null, costCurrency: "VND", sku: "P", rows: [], ledger: { checked: 3, mismatched: 1 }, onOrder: null,
  };
  /** counts n days ago, for the sales nobody recorded */
  const counts = (...c: [daysAgo: number, qty: number][]) => ({ timezone: "UTC", goods: [], anchors: c.map(([n, qty], i) => ({ id: `c${i}`, qty, at: new Date(`${day(n)}T20:00:00Z`), recordedAt: new Date(`${day(n)}T20:00:00Z`) })) });
  const cases: Record<string, object> = {
    countsOnly: { stockHistory: counts([15, 100], [1, 30]), estimatedDailySales: 4 }, countsAndSales: { stockHistory: counts([15, 100], [1, 30]), rows: rows(4, () => 3) }, countsAside: { stockHistory: counts([70, 100], [65, 60]), rows: rows(30, () => 3) },
    countsNegative: { stockHistory: counts([10, 5], [2, 50]) }, countsLoss: { stockHistory: counts([10, 90], [2, 5]), rows: rows(20, () => 3) }, countsSoldOut: { stockHistory: counts([10, 90], [2, 0]) }, countsTooLong: { stockHistory: counts([50, 90], [2, 5]) },
    countsImplausible: { stockHistory: counts([10, 9000], [2, 5]), estimatedDailySales: 2 }, countsUnclear: { stockHistory: { ...counts([10, 90], [2, 5]), goods: [{ type: "RECEIPT", delta: 5, at: new Date(`${day(5)}T10:00:00Z`), recordedAt: new Date(`${day(1)}T10:00:00Z`) }] } },
    nothing: {}, estimate: { estimatedDailySales: 4 }, few: { rows: rows(5, () => 3) }, short: { rows: rows(22, () => 3) },
    steady: { rows: rows(60, (i) => 10 + (i % 3)), estimatedDailySales: 4, unitCostMinor: 2000n, moq: 24, packSize: 12 },
    usdc: { rows: rows(60, (i) => 10 + (i % 7)), unitCostMinor: 1_250_000n, costCurrency: "USDC", moq: 24 },
    minMax: { rows: rows(60, (i) => 10 + (i % 7)), minQty: 200, maxQty: 220, moq: 500 }, minOnly: { rows: rows(60, () => 1), minQty: 300 }, maxOnly: { rows: rows(60, (i) => 10 + (i % 7)), maxQty: 90 },
    packs: { rows: rows(60, (i) => 10 + (i % 7)), packSize: 12 },
    intermittent: { rows: rows(90, (i) => (i % 9 === 0 ? 6 : 0)) }, erratic: { rows: rows(90, (i) => (i % 9 === 0 ? 1 + (i % 4) * 30 : 0)) }, wild: { rows: rows(90, (i) => 1 + ((i * 37) % 50)) },
    up: { rows: rows(60, (i) => (i > 45 ? 40 : 4)), lastCountedAt: day(40) }, down: { rows: rows(60, (i) => (i > 45 ? 1 : 20)), lastCountedAt: null },
    outlier: { rows: rows(60, (i) => (i === 30 ? 500 : 5)) }, zeros: { rows: rows(40, (i) => (i > 20 ? 0 : 5)) },
    stockouts: { rows: rows(40, () => 3).map((r, i) => ({ ...r, stockoutFlag: i % 4 === 0 })) }, conflict: { rows: [...rows(40, () => 3), ...rows(5, () => 9, "CSV")] }, uncounted: { rows: rows(30, () => 3), onHand: null, lastCountedAt: null },
  };

  it.each(Object.keys(cases))("engine output is fully translated: %s", (name) => {
    const r = analyzeProduct({ ...base, ...cases[name] } as unknown as ProductInput);
    const texts = [...r.explanation.reasons, ...r.explanation.dataUsed, r.quality.label, ...r.quality.anomalies.map((a) => a.text)];
    expect(texts.length).toBeGreaterThan(0);
    for (const s of texts) expect(VIETNAMESE.test(englishStoredText(s)), `${s}\n → ${englishStoredText(s)}`).toBe(false);
  });

  it("method names, demand patterns and rarely produced sentences", () => {
    const more = [
      ...Object.values(METHOD_LABEL),
      ...[[], [5, 5, 5], [0, 0, 5, 0, 0, 5], [0, 0, 1, 0, 0, 90], [1, 90, 1, 90]].map((d) => demandPattern(d).label),
      "3 lần bán trong sổ kho không khớp số bán đã ghi. Sổ kho được giữ nguyên, số bán không bị cộng lại.",
      "Chi phí dự kiến theo giá hóa đơn gần nhất: 170000 đ.",
      "trang 2, dòng 7", "dòng 7", "nhập tay",
    ];
    for (const s of more) expect(VIETNAMESE.test(englishStoredText(s)), `${s} → ${englishStoredText(s)}`).toBe(false);
    expect(englishStoredText("Tồn kho hiện tại 20 lon, kiểm kê cách đây 2 ngày.")).toBe("Current stock 20 can, counted 2 days ago.");
    expect(englishStoredText("Câu chưa có mẫu.")).toBe("Câu chưa có mẫu.");
    expect(Object.keys(FLAG_TEXT).every((k) => k in forecast.FLAG_LABEL)).toBe(true);
  });
});
