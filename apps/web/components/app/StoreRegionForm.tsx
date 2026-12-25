"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { countryProfile, languageOf } from "@stockai/shared";
import { apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { Form } from "@/components/ui/Form";
import { useToast } from "@/components/ui/Toast";
import { useI18n } from "@/lib/i18n/client";
import { CountrySelect, CurrencyOptions, LanguageOptions, TimeZoneSelect } from "./RegionFields";

type StoreRegion = { country: string | null; locale: string; timezone: string; currency: string; unitSystem: string };

/** Country, language, currency, time zone and units of a store. Changing them never rewrites recorded amounts. */
export function StoreRegionForm({ storeId, region, canEdit }: { storeId: string; region: StoreRegion; canEdit: boolean }) {
  const { t, fmt } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [v, setV] = useState({ ...region, country: region.country ?? "", language: languageOf(region.locale) as string });
  const set = (patch: Partial<typeof v>) => setV((x) => ({ ...x, ...patch }));

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const body = {
      ...(v.country ? { country: v.country } : {}),
      locale: v.country ? `${v.language}-${v.country}` : v.language,
      timezone: v.timezone,
      currency: v.currency,
      unitSystem: v.unitSystem,
    };
    setPending(true);
    setError(null);
    const r = await apiWrite("PATCH", `/api/v1/stores/${storeId}`, body, { key: idem.keyFor(JSON.stringify(body)) });
    setPending(false);
    if (!r.ok) return setError(r.error);
    idem.reset();
    toast(t("common.changesSaved"));
    router.refresh();
  }

  return (
    <Form onSubmit={onSubmit} noValidate className="grid gap-4 border-t border-line-soft px-5 py-5 sm:grid-cols-2 sm:px-6">
      {error && (
        <p role="alert" className="alert-error sm:col-span-2">
          {fmt.error(error.code)}
        </p>
      )}
      <div>
        <label htmlFor="sr-country" className="label">{t("region.country")}</label>
        <CountrySelect
          id="sr-country"
          emptyLabel={t("region.notSet")}
          disabled={!canEdit}
          value={v.country}
          onChange={(e) => {
            const p = countryProfile(e.target.value);
            set(e.target.value ? { country: e.target.value, timezone: p.timezone === "UTC" ? v.timezone : p.timezone, unitSystem: p.unitSystem } : { country: "" });
          }}
        />
      </div>
      <div>
        <label htmlFor="sr-timezone" className="label">{t("settings.timeZone")}</label>
        <TimeZoneSelect id="sr-timezone" current={region.timezone} disabled={!canEdit} value={v.timezone} onChange={(e) => set({ timezone: e.target.value })} />
      </div>
      <div>
        <label htmlFor="sr-currency" className="label">{t("region.storeCurrency")}</label>
        <select id="sr-currency" className="input" disabled={!canEdit} value={v.currency} onChange={(e) => set({ currency: e.target.value })}>
          <CurrencyOptions />
        </select>
        <p className="hint">{t("region.currencyHint")}</p>
      </div>
      <div>
        <label htmlFor="sr-language" className="label">{t("region.storeLanguage")}</label>
        <select id="sr-language" className="input" disabled={!canEdit} value={v.language} onChange={(e) => set({ language: e.target.value })}>
          <LanguageOptions />
        </select>
      </div>
      <div>
        <label htmlFor="sr-units" className="label">{t("region.units")}</label>
        <select id="sr-units" className="input" disabled={!canEdit} value={v.unitSystem} onChange={(e) => set({ unitSystem: e.target.value })}>
          <option value="METRIC">{t("region.metric")}</option>
          <option value="US">{t("region.usUnits")}</option>
        </select>
      </div>
      {canEdit && (
        <div className="flex items-end justify-end">
          <button type="submit" disabled={pending} className="btn btn-primary w-full sm:w-auto">
            {pending ? t("common.saving") : t("common.saveChanges")}
          </button>
        </div>
      )}
    </Form>
  );
}
