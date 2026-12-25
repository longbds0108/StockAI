import type { CurrencyCode } from "./currency";

/**
 * Country, locale, time zone and units (ADR-005). A country only suggests defaults; the owner can change each one.
 * The interface language is the first part of the store locale ("vi" in "vi-VN"); the rest controls formats.
 */
export const UI_LANGUAGES = ["en", "vi"] as const;
export type UiLanguage = (typeof UI_LANGUAGES)[number];
export const DEFAULT_LANGUAGE: UiLanguage = "en";
export const isUiLanguage = (v: unknown): v is UiLanguage => UI_LANGUAGES.includes(v as UiLanguage);

export const UNIT_SYSTEMS = ["METRIC", "US"] as const;
export type UnitSystem = (typeof UNIT_SYSTEMS)[number];

export type CountryProfile = { country: string; locale: string; timezone: string; localCurrency: CurrencyCode | null; unitSystem: UnitSystem };

const p = (country: string, locale: string, timezone: string, localCurrency: CurrencyCode | null, unitSystem: UnitSystem = "METRIC"): CountryProfile => ({ country, locale, timezone, localCurrency, unitSystem });

const PROFILES: Record<string, CountryProfile> = Object.fromEntries(
  [
    p("VN", "vi-VN", "Asia/Ho_Chi_Minh", "VND"),
    p("US", "en-US", "America/New_York", "USD", "US"),
    p("SG", "en-SG", "Asia/Singapore", "SGD"),
    p("TH", "en-TH", "Asia/Bangkok", "THB"),
    p("JP", "en-JP", "Asia/Tokyo", "JPY"),
    p("DE", "en-DE", "Europe/Berlin", "EUR"),
    p("FR", "en-FR", "Europe/Paris", "EUR"),
    p("ES", "en-ES", "Europe/Madrid", "EUR"),
    p("IT", "en-IT", "Europe/Rome", "EUR"),
    p("NL", "en-NL", "Europe/Amsterdam", "EUR"),
    p("IE", "en-IE", "Europe/Dublin", "EUR"),
    p("PT", "en-PT", "Europe/Lisbon", "EUR"),
    p("AT", "en-AT", "Europe/Vienna", "EUR"),
    p("BE", "en-BE", "Europe/Brussels", "EUR"),
    p("FI", "en-FI", "Europe/Helsinki", "EUR"),
    p("GR", "en-GR", "Europe/Athens", "EUR"),
  ].map((x) => [x.country, x]),
);

/** Incoterms 2020: who pays for and carries the risk of an international delivery. Recorded, not calculated. */
export const INCOTERMS = ["EXW", "FCA", "FAS", "FOB", "CFR", "CIF", "CPT", "CIP", "DAP", "DPU", "DDP"] as const;

/** ISO 3166-1 alpha-2 */
export const COUNTRY_CODES: readonly string[] = (
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ " +
  "DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP " +
  "KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ " +
  "OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ " +
  "UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW"
).split(" ");
const COUNTRY_SET = new Set(COUNTRY_CODES);
export const isCountryCode = (v: unknown): v is string => typeof v === "string" && COUNTRY_SET.has(v);
/** countries with their own defaults, listed first in pickers */
export const PROFILED_COUNTRIES = Object.keys(PROFILES);

export function countryProfile(country: string | null | undefined): CountryProfile {
  const known = country ? PROFILES[country] : undefined;
  return known ?? p(country ?? "", country ? `en-${country}` : "en", "UTC", null);
}

export function isTimeZone(v: unknown): v is string {
  if (typeof v !== "string" || v.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: v });
    return true;
  } catch {
    return false;
  }
}

/** "vi", "en-SG": an interface language we have, and optionally a region */
export const isLocaleTag = (v: unknown): v is string => typeof v === "string" && /^(en|vi)(-[A-Z]{2})?$/.test(v);
export const languageOf = (locale: string | null | undefined): UiLanguage => {
  const l = (locale ?? "").split("-")[0];
  return isUiLanguage(l) ? l : DEFAULT_LANGUAGE;
};
/** Interface language with the store's regional formats: ("en", "vi-VN") → "en-VN". */
export function formatLocale(language: UiLanguage, storeLocale: string, country: string | null): string {
  if (languageOf(storeLocale) === language) return storeLocale;
  // CLDR has no en-VN data and falls back to plain English, which is what we want
  return country ? `${language}-${country}` : language;
}

/** Offset of a time zone at an instant, in ms (positive east of UTC). */
function offsetAt(ms: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(ms));
  const v = (t: string) => Number(parts.find((x) => x.type === t)!.value);
  return Date.UTC(v("year"), v("month") - 1, v("day"), v("hour"), v("minute"), v("second")) - Math.floor(ms / 1000) * 1000;
}

/** The instant a wall clock shows `ymd hh:mm` in a time zone, daylight saving included. */
export function zonedTime(ymd: string, hhmm: string, timeZone: string): Date {
  const wall = Date.parse(`${ymd}T${hhmm}:00Z`);
  if (Number.isNaN(wall)) return new Date(Number.NaN);
  const first = wall - offsetAt(wall, timeZone);
  return new Date(wall - offsetAt(first, timeZone));
}

/* ---------------- units ---------------- */

/** `aliases`: other English spellings; `viAliases`: other Vietnamese words */
export type UnitInfo = { code: string; aliases: readonly string[]; viAliases: readonly string[]; label: Record<UiLanguage, string>; measure?: { dimension: "MASS" | "VOLUME"; toBase: number; system: UnitSystem | "BOTH" } };
const u = (code: string, en: string, vi: string, aliases: string[] = [], viAliases: string[] = [], measure?: UnitInfo["measure"]): UnitInfo => ({ code, label: { en, vi }, aliases, viAliases, measure });

/** Units we can name in each language. A product's unit stays the text its owner typed; this only labels it. */
export const UNITS: readonly UnitInfo[] = [
  u("piece", "piece", "cái", ["pcs", "pc"], ["chiếc"]),
  u("can", "can", "lon"),
  u("bottle", "bottle", "chai", ["btl"]),
  u("box", "box", "hộp"),
  u("carton", "carton", "thùng", ["case", "ctn"]),
  u("pack", "pack", "gói", ["pkt"]),
  u("bag", "bag", "túi", [], ["bao", "bịch"]),
  u("crate", "crate", "két"),
  u("blister", "blister", "vỉ"),
  u("tube", "tube", "tuýp"),
  u("jar", "jar", "hũ", [], ["lọ"]),
  u("roll", "roll", "cuộn"),
  u("ream", "ream", "ram"),
  u("sheet", "sheet", "tờ"),
  u("loaf", "loaf", "ổ"),
  u("kg", "kg", "kg", ["kilogram"], ["ký", "kí"], { dimension: "MASS", toBase: 1000, system: "METRIC" }),
  u("g", "g", "g", ["gr", "gram"], [], { dimension: "MASS", toBase: 1, system: "METRIC" }),
  u("l", "L", "lít", ["liter", "litre"], [], { dimension: "VOLUME", toBase: 1000, system: "METRIC" }),
  u("ml", "mL", "ml", [], [], { dimension: "VOLUME", toBase: 1, system: "METRIC" }),
  u("lb", "lb", "lb", ["pound", "lbs"], [], { dimension: "MASS", toBase: 453.59237, system: "US" }),
  u("oz", "oz", "oz", ["ounce"], [], { dimension: "MASS", toBase: 28.349523125, system: "US" }),
  u("gal", "gal", "gal", ["gallon"], [], { dimension: "VOLUME", toBase: 3785.411784, system: "US" }),
  u("floz", "fl oz", "fl oz", [], [], { dimension: "VOLUME", toBase: 29.5735295625, system: "US" }),
];

const UNIT_INDEX = new Map<string, UnitInfo>();
for (const x of UNITS) for (const k of [x.code, x.label.en, x.label.vi, ...x.aliases, ...x.viAliases]) UNIT_INDEX.set(k.toLowerCase().normalize("NFC"), x);
export const findUnit = (text: string): UnitInfo | undefined => UNIT_INDEX.get(text.trim().toLowerCase().normalize("NFC"));
/**
 * "lon" → "can" in English. A unit already written in the reader's language, and a unit we do not know, stay exactly
 * as typed. "can" stays "can" in Vietnamese too: there it is also the word for a jerrycan.
 */
export function unitLabel(text: string | null | undefined, language: UiLanguage): string {
  if (!text) return "";
  const x = findUnit(text);
  if (!x || x.code === "can" && text.trim().toLowerCase() === "can") return text;
  const own = (language === "vi" ? [x.label.vi, ...x.viAliases] : [x.code, x.label.en, ...x.aliases]).map((w) => w.toLowerCase().normalize("NFC"));
  return own.includes(text.trim().toLowerCase().normalize("NFC")) ? text : x.label[language];
}
/** Units offered in forms: counted units, then the weights and volumes of the store's system. */
export const suggestedUnits = (language: UiLanguage, system: UnitSystem): string[] =>
  UNITS.filter((x) => !x.measure || x.measure.system === system).map((x) => x.label[language]);

/** Weight or volume between units, for information only: stock is always a whole number of the product's own unit. */
export function convertMeasure(value: number, from: string, to: string): number | null {
  const a = findUnit(from)?.measure;
  const b = findUnit(to)?.measure;
  return a && b && a.dimension === b.dimension ? (value * a.toBase) / b.toBase : null;
}
