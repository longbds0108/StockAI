"use client";

import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { useRouter } from "@/lib/client/router";
import { COUNTRY_CODES, languageOf, PROFILED_COUNTRIES, UI_LANGUAGES } from "@stockai/shared";
import { useI18n } from "@/lib/i18n/client";
import { languageCookie } from "@/lib/i18n/language";

/** Pickers for country, time zone and language (ADR-005). Names come from the browser's own Intl data. */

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
  const field = useRef<HTMLSelectElement>(null);
  const choose = (value: string) => {
    document.cookie = languageCookie(languageOf(value));
    router.refresh();
  };
  // The field can be used as soon as it is drawn, before React listens to it. React keeps what it shows but never hears
  // of the choice, so it is taken up here. autoComplete: the browser must not put an earlier choice back on a reload.
  useEffect(() => {
    if (field.current && field.current.value !== language) choose(field.current.value);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when React takes over
  }, []);
  return (
    <select ref={field} aria-label={t("region.language")} autoComplete="off" className={className} value={language} onChange={(e) => choose(e.target.value)}>
      <LanguageOptions />
    </select>
  );
}
