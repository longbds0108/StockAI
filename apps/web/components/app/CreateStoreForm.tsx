"use client";

import { useI18n } from "@/lib/i18n/client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { countryProfile, DEFAULT_CURRENCY, STORE_CATEGORIES } from "@stockai/shared";
import { Form } from "@/components/ui/Form";
import { apiWrite, fieldErrors, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { CATEGORY_LABEL } from "@/lib/i18n/labels";
import { CountrySelect, CurrencyOptions, TimeZoneSelect, useDeviceTimeZone } from "./RegionFields";

export function CreateStoreForm({ arcEnabled }: { arcEnabled: boolean }) {
  const { t, fmt, language } = useI18n();
  const [country, setCountry] = useState("");
  const deviceZone = useDeviceTimeZone();
  const [chosenZone, setTimezone] = useState<string | null>(null);
  const timezone = chosenZone ?? deviceZone;
  const [currency, setCurrency] = useState<string>(DEFAULT_CURRENCY);
  const router = useRouter();
  const idem = useIdempotencyKey();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = { name: String(f.get("name") ?? ""), category: String(f.get("category")), mode: String(f.get("mode") ?? "WEB2_VND"), ...(country ? { country } : {}), locale: country ? `${language}-${country}` : language, timezone, currency };
    setPending(true);
    setError(null);
    const res = await apiWrite<{ id: string }>("POST", "/api/v1/stores", body, { key: idem.keyFor(JSON.stringify(body)) });
    if (!res.ok) {
      setError(res.error);
      setPending(false);
      return;
    }
    const sw = new FormData();
    sw.set("storeId", res.data.id);
    await fetch("/app/switch", { method: "POST", body: sw, credentials: "same-origin" });
    router.replace("/app/dashboard");
    router.refresh();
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
              const zone = countryProfile(e.target.value).timezone;
              if (zone !== "UTC") setTimezone(zone);
            }}
          />
        </div>
        <div>
          <label htmlFor="currency" className="label">{t("region.storeCurrency")}</label>
          <select id="currency" className="input" value={currency} onChange={(e) => setCurrency(e.target.value)}>
            <CurrencyOptions />
          </select>
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="timezone" className="label">{t("settings.timeZone")}</label>
          <TimeZoneSelect id="timezone" current={timezone} value={timezone} onChange={(e) => setTimezone(e.target.value)} />
        </div>
      </div>
      <fieldset>
        <legend className="label">{t("common.mode")}</legend>
        <div className="space-y-2">
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-line p-3.5 has-[:checked]:border-primary has-[:checked]:bg-blush/50">
            <input type="radio" name="mode" value="WEB2_VND" defaultChecked className="mt-1 accent-[#f4512c]" />
            <span>
              <span className="block text-[15px] font-[550]">{t("common.storeNoBlockchain")}</span>
              <span className="block text-[13px] text-muted">{t("common.manageStockPurchaseOrdersAndPayables")}</span>
            </span>
          </label>
          {arcEnabled && (
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-line p-3.5 has-[:checked]:border-primary has-[:checked]:bg-blush/50">
              <input type="radio" name="mode" value="ARC_TESTNET" className="mt-1 accent-[#f4512c]" />
              <span>
                <span className="block text-[15px] font-[550]">{t("common.arcTestnetDemo")}</span>
                <span className="block text-[13px] text-muted">{t("common.aTestEnvironmentWithTestUsdc")}</span>
              </span>
            </label>
          )}
        </div>
      </fieldset>
      <button type="submit" disabled={pending} className="btn btn-primary w-full disabled:opacity-60">
        {pending ? t("common.creating") : t("common.createAStore")}
      </button>
    </Form>
  );
}
