"use client";

import { useState } from "react";
import { useRouter } from "@/lib/client/router";
import { countryProfile, languageOf, STORE_CATEGORIES } from "@stockai/shared";
import { CATEGORY_LABEL } from "@/lib/i18n/labels";
import { apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { Form } from "@/components/ui/Form";
import { useToast } from "@/components/ui/Toast";
import { useI18n } from "@/lib/i18n/client";
import { CountrySelect, LanguageOptions, TimeZoneSelect } from "./RegionFields";

type StoreRegion = { name: string; category: string; staleCountHours: number; country: string | null; locale: string; timezone: string; currency: string; unitSystem: string };

/** Name, business type, country, language, time zone and units of a store. New amounts are in USDC; amounts recorded before keep their currency. */
export function StoreRegionForm({ storeId, region, canEdit }: { storeId: string; region: StoreRegion; canEdit: boolean }) {
  const { t, fmt } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [v, setV] = useState({ ...region, staleCountHours: String(region.staleCountHours), country: region.country ?? "", language: languageOf(region.locale) as string });
  const set = (patch: Partial<typeof v>) => setV((x) => ({ ...x, ...patch }));

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const body = {
      name: v.name.trim(),
      category: v.category,
      staleCountHours: Number(v.staleCountHours),
      ...(v.country ? { country: v.country } : {}),
      locale: v.country ? `${v.language}-${v.country}` : v.language,
      timezone: v.timezone,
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
        <label htmlFor="sr-name" className="label">{t("common.storeName")}</label>
        <input id="sr-name" className="input" maxLength={80} disabled={!canEdit} value={v.name} onChange={(e) => set({ name: e.target.value })} />
      </div>
      <div>
        <label htmlFor="sr-category" className="label">{t("common.businessType")}</label>
        <select id="sr-category" className="input" disabled={!canEdit} value={v.category} onChange={(e) => set({ category: e.target.value })}>
          {STORE_CATEGORIES.map((c) => <option key={c} value={c}>{t(CATEGORY_LABEL[c])}</option>)}
        </select>
      </div>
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
        <p className="label">{t("region.storeCurrency")}</p>
        <p className="input flex items-center">USDC</p>
        <p className="hint">{t(region.currency === "USDC" ? "region.usdcStore" : "region.legacyCurrency", { currency: region.currency })}</p>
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
      <div>
        <label htmlFor="sr-stale" className="label">{t("region.staleCount")}</label>
        <select id="sr-stale" className="input" disabled={!canEdit} value={v.staleCountHours} onChange={(e) => set({ staleCountHours: e.target.value })}>
          {[...new Set([24, 48, 72, 168, region.staleCountHours])].sort((a, b) => a - b).map((h) => <option key={h} value={h}>{t("region.staleHours", { n: h })}</option>)}
        </select>
        <p className="hint">{t("region.staleCountHint")}</p>
      </div>
      {canEdit && (
        <div className="flex items-end justify-end sm:col-span-2">
          <button type="submit" disabled={pending} className="btn btn-primary w-full sm:w-auto">
            {pending ? t("common.saving") : t("common.saveChanges")}
          </button>
        </div>
      )}
    </Form>
  );
}
