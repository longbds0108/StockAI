"use client";

import { useI18n } from "@/lib/i18n/client";
import { languageCookie } from "@/lib/i18n/language";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { countryProfile, languageOf, STORE_CATEGORIES } from "@stockai/shared";
import { Form } from "@/components/ui/Form";
import { apiWrite, fieldErrors, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { CATEGORY_LABEL } from "@/lib/i18n/labels";
import { CountrySelect, LanguageOptions, TimeZoneSelect, useDeviceTimeZone } from "./RegionFields";

/**
 * Every store counts in USDC (ADR-008). It starts in the reader's language and the device's time zone; choosing a
 * country suggests the time zone, and a field the person has set themselves is left alone.
 */
export function CreateStoreForm({ arcEnabled }: { arcEnabled: boolean }) {
  const { t, fmt, language } = useI18n();
  const [country, setCountry] = useState("");
  const deviceZone = useDeviceTimeZone();
  const [chosenZone, setTimezone] = useState<string | null>(null);
  const profile = countryProfile(country);
  const timezone = chosenZone ?? (profile.timezone === "UTC" ? deviceZone : profile.timezone);
  const [storeLanguage, setLanguage] = useState<string>(languageOf(language));
  const router = useRouter();
  const idem = useIdempotencyKey();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = { name: String(f.get("name") ?? ""), category: String(f.get("category")), ...(country ? { country } : {}), locale: country ? `${storeLanguage}-${country}` : storeLanguage, timezone };
    setPending(true);
    setError(null);
    const res = await apiWrite<{ id: string }>("POST", "/api/v1/stores", body, { key: idem.keyFor(JSON.stringify(body)) });
    if (!res.ok) {
      setError(res.error);
      setPending(false);
      return;
    }
    // the language chosen for the store is also this person's choice: an older one on this device must not win over it
    document.cookie = languageCookie(languageOf(storeLanguage));
    const sw = new FormData();
    sw.set("storeId", res.data.id);
    await fetch("/app/switch", { method: "POST", body: sw, credentials: "same-origin" });
    // first forget the pages of another store, then open
    router.refresh();
    router.replace("/app/setup");
  }

  const fe = fieldErrors(error ?? undefined);
  return (
    <Form onSubmit={onSubmit} className="mt-6 space-y-5" noValidate>
      {error && (
        <p role="alert" className="alert-error">
          {fmt.error(error.code)}
        </p>
      )}
      <div>
        <label htmlFor="name" className="label">
          {t("common.storeName")}
        </label>
        <input id="name" name="name" required maxLength={80} className="input" placeholder={t("common.cornerMarket")} aria-invalid={fe.name || undefined} />
        {fe.name && <p className="field-error">{t("common.enterAStoreNameUpTo")}</p>}
      </div>
      <div>
        <label htmlFor="category" className="label">
          {t("common.businessType")}
        </label>
        <select id="category" name="category" className="input" defaultValue="GROCERY">
          {STORE_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {t(CATEGORY_LABEL[c])}
            </option>
          ))}
        </select>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="country" className="label">{t("region.country")}</label>
          <CountrySelect
            id="country"
            emptyLabel={t("region.notSet")}
            value={country}
            onChange={(e) => {
              setCountry(e.target.value);
              if (countryProfile(e.target.value).timezone !== "UTC") setTimezone(null); // follow the new country
            }}
          />
        </div>
        <div>
          <label htmlFor="storeLanguage" className="label">{t("region.storeLanguage")}</label>
          <select id="storeLanguage" className="input" value={storeLanguage} onChange={(e) => setLanguage(e.target.value)}>
            <LanguageOptions />
          </select>
        </div>
        <div>
          <label htmlFor="timezone" className="label">{t("settings.timeZone")}</label>
          <TimeZoneSelect id="timezone" current={timezone} value={timezone} onChange={(e) => setTimezone(e.target.value)} />
        </div>
      </div>
      <p className="rounded-xl border border-line bg-blush/50 p-3.5 text-[13px] text-muted">
        <span className="block text-[15px] font-[550] text-ink">USDC</span>
        {t(arcEnabled ? "region.usdcTestnetStore" : "region.usdcStore")}
      </p>
      <button type="submit" disabled={pending} className="btn btn-primary w-full disabled:opacity-60">
        {pending ? t("common.creating") : t("common.createAStore")}
      </button>
    </Form>
  );
}
