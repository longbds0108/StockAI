"use client";

import { useMemo, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { COUNTRY_CODES, CURRENCIES, CURRENCY_CODES, PROFILED_COUNTRIES, UI_LANGUAGES } from "@stockai/shared";
import { useI18n } from "@/lib/i18n/client";

/** Pickers for country, currency, time zone and language (ADR-005). Names come from the browser's own Intl data. */

const LANGUAGE_NAME: Record<(typeof UI_LANGUAGES)[number], string> = { en: "English", vi: "Tiếng Việt" };

const never = () => () => {};
/**
 * False on the server and while hydrating. Names and time zones come from the browser's Intl data, which can differ
 * from the server's: long lists are filled in only after hydration.
 */
const useHydrated = () => useSyncExternalStore(never, () => true, () => false);
/** The device's time zone; UTC on the server. */
export const useDeviceTimeZone = () => useSyncExternalStore(never, () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", () => "UTC");

type SelectProps = Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "children">;

export function CurrencyOptions() {
  const { locale } = useI18n();
  const names = useMemo(() => new Intl.DisplayNames([locale], { type: "currency" }), [locale]);
  return CURRENCY_CODES.map((c) => {
    // Intl knows ISO 4217 codes only; asking it for a stablecoin throws
    const name = CURRENCIES[c].kind === "FIAT" ? names.of(c) : undefined;
    return (
      <option key={c} value={c} suppressHydrationWarning>
        {name && name !== c ? `${c} · ${name}` : c}
      </option>
    );
  });
}

export function CountrySelect({ emptyLabel, ...props }: SelectProps & { emptyLabel: string }) {
  const value = String(props.value ?? props.defaultValue ?? "");
  const { locale } = useI18n();
  const hydrated = useHydrated();
  const [first, rest] = useMemo(() => {
    const names = new Intl.DisplayNames([locale], { type: "region" });
    const named = (codes: readonly string[]) => codes.map((c) => ({ c, name: names.of(c) ?? c })).sort((a, b) => a.name.localeCompare(b.name, locale));
    if (!hydrated) return [named(PROFILED_COUNTRIES.concat(value && !PROFILED_COUNTRIES.includes(value) ? [value] : [])), []];
    return [named(PROFILED_COUNTRIES), named(COUNTRY_CODES.filter((c) => !PROFILED_COUNTRIES.includes(c)))];
  }, [locale, hydrated, value]);
  const option = (x: { c: string; name: string }) => (
    <option key={x.c} value={x.c} suppressHydrationWarning>
      {x.name}
    </option>
  );
  return (
    <select className="input" {...props}>
      <option value="">{emptyLabel}</option>
      <optgroup label="★">{first.map(option)}</optgroup>
      <optgroup label="A–Z">{rest.map(option)}</optgroup>
    </select>
  );
}

export function TimeZoneSelect({ current, ...props }: SelectProps & { current: string }) {
  // names differ between browsers (Asia/Saigon, Asia/Ho_Chi_Minh): the stored one is always in the list
  const hydrated = useHydrated();
  const zones = useMemo(() => [...new Set(["UTC", current, ...(hydrated ? Intl.supportedValuesOf("timeZone") : [])])].sort(), [current, hydrated]);
  return (
    <select className="input" {...props}>
      {zones.map((z) => (
        <option key={z} value={z}>
          {z}
        </option>
      ))}
    </select>
  );
}

export function LanguageOptions() {
  return UI_LANGUAGES.map((l) => (
    <option key={l} value={l} lang={l}>
      {LANGUAGE_NAME[l]}
    </option>
  ));
}

/** The reader's own language, kept in a cookie on this device. It never changes the store's settings. */
export function LanguageSwitch({ className = "input" }: { className?: string }) {
  const { t, language } = useI18n();
  const router = useRouter();
  return (
    <select
      aria-label={t("region.language")}
      className={className}
      value={language}
      onChange={(e) => {
        document.cookie = `stockai_lang=${e.target.value}; path=/; max-age=31536000; samesite=lax`;
        router.refresh();
      }}
    >
      <LanguageOptions />
    </select>
  );
}
