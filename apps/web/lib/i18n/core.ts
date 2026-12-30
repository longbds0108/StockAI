import { type CurrencyCode, currencyInfo, formatLocale, formatMoney, moneyInputText, parseMoneyInput, type UiLanguage, type UnitSystem, unitLabel } from "@stockai/shared";
import { ERROR_TEXT } from "./labels";
import { englishStoredText } from "./stored-text";
import type en from "./messages/en.json";

/**
 * Interface texts (ADR-005). One JSON catalog per language with the same keys. This file knows no catalog, so that the
 * browser gets the reader's language only (client.tsx); the server has them all (texts.ts).
 */
export type MessageKey = keyof typeof en;
export type Messages = Record<MessageKey, string>;

export type Params = Record<string, string | number | null | undefined>;
/** Text for a key. A string that is not a key (for example a status we do not know) comes back unchanged. */
// {n} fills in a value; {n|day|days} picks the word for one or for any other number (languages with plurals only)
export function textOf(messages: Messages, key: string, params?: Params): string {
  const text = messages[key as MessageKey] ?? key;
  if (!params) return text;
  return text.replace(/\{(\w+)(?:\|([^|{}]*)\|([^|{}]*))?\}/g, (m, name: string, one?: string, other?: string) => {
    if (!(name in params)) return m;
    const value = String(params[name] ?? "");
    return other === undefined ? value : value === "1" ? one! : other;
  });
}

/** Everything a page needs to know about where the reader and the store are. Plain data: crosses to the browser. */
export type Region = {
  language: UiLanguage;
  /** formats: interface language with the store's region */
  locale: string;
  timezone: string;
  /** the store's reference currency */
  currency: CurrencyCode;
  /** which weights and volumes forms suggest */
  unitSystem: UnitSystem;
};

export const regionOf = (store: { locale: string; country: string | null; timezone: string; currency: string; unitSystem: string }, language: UiLanguage): Region => ({
  language,
  locale: formatLocale(language, store.locale, store.country),
  timezone: store.timezone,
  // new amounts are typed in USDC, also in a store that used another currency before (ADR-008)
  currency: "USDC",
  unitSystem: store.unitSystem === "US" ? "US" : "METRIC",
});

export type T = (key: MessageKey | (string & {}), params?: Params) => string;
export type I18n = Region & { t: T; fmt: ReturnType<typeof makeFormats> };

const YMD = /^\d{4}-\d{2}-\d{2}$/;
/** A calendar date has no time zone; an instant is shown in the store's time zone. */
const at = (iso: string | Date, timeZone: string) => (typeof iso === "string" && YMD.test(iso) ? { d: new Date(`${iso}T00:00:00Z`), timeZone: "UTC" } : { d: new Date(iso), timeZone });

function makeFormats(r: Region, messages: Messages) {
  const date = (iso: string | Date | null | undefined, options: Intl.DateTimeFormatOptions) => {
    if (!iso) return "—";
    const { d, timeZone } = at(iso, r.timezone);
    return Number.isNaN(d.getTime()) ? "—" : new Intl.DateTimeFormat(r.locale, { ...options, timeZone }).format(d);
  };
  return {
    qty: (n: number) => n.toLocaleString(r.locale),
    number: (n: number, options?: Intl.NumberFormatOptions) => n.toLocaleString(r.locale, options),
    /** a calculated figure, one decimal by default; "—" when unknown */
    num: (n: number | null | undefined, digits = 1) => (n === null || n === undefined || !Number.isFinite(n) ? "—" : n.toLocaleString(r.locale, { maximumFractionDigits: digits })),
    date,
    day: (iso: string | Date | null | undefined) => date(iso, { day: "numeric", month: "numeric", year: "numeric" }),
    dateTime: (iso: string | Date | null | undefined) => date(iso, { dateStyle: "short", timeStyle: "short" }),
    /** an amount in its own currency, never converted */
    money: (minor: string | number | bigint | null | undefined, currency: string) => formatMoney(minor, currency, r.locale),
    moneyInput: (minor: string | null | undefined, currency: string) => (minor == null || minor === "" ? "" : moneyInputText(minor, currency, r.locale)),
    /** typed text → minor units as a digit string, or null when it is not a clear amount */
    parseMoney: (text: string, currency: string): string | null => {
      try {
        return parseMoneyInput(text, currency, r.locale).toString();
      } catch {
        return null;
      }
    },
    symbol: (currency: string) => currencyInfo(currency).symbol,
    unit: (text: string | null | undefined) => unitLabel(text, r.language),
    /** a Vietnamese sentence the engine stored, in the reader's language */
    stored: (text: string) => (r.language === "vi" ? text : englishStoredText(text)),
    error: (code: string) => textOf(messages, ERROR_TEXT[code] ?? ERROR_TEXT.INTERNAL!),
  };
}

export const i18nOf = (region: Region, messages: Messages): I18n => ({ ...region, t: (key, params) => textOf(messages, key, params), fmt: makeFormats(region, messages) });

/** Signed-out pages, before any store is known. */
export const DEFAULT_REGION: Region = { language: "en", locale: "en", timezone: "UTC", currency: "USDC", unitSystem: "METRIC" };
