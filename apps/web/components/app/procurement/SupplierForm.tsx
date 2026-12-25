"use client";

import { useI18n } from "@/lib/i18n/client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { Form } from "@/components/ui/Form";
import { useToast } from "@/components/ui/Toast";
import { INCOTERMS } from "@stockai/shared";
import { CountrySelect, CurrencyOptions, LanguageOptions } from "../RegionFields";
import { ErrorBox, Labeled } from "./shared";

export function SupplierForm({ storeId }: { storeId: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const str = (k: string) => String(fd.get(k) ?? "").trim() || null;
    const body = {
      name: String(fd.get("name") ?? "").trim(),
      phone: str("phone"),
      zalo: str("zalo"),
      email: str("email"),
      country: str("country"),
      currency: str("currency"),
      language: str("language"),
      incoterm: str("incoterm"),
      preferredChannel: String(fd.get("preferredChannel") ?? "PHONE"),
      deliveryTerms: str("deliveryTerms"),
      notes: str("notes"),
    };
    setPending(true);
    setError(null);
    const r = await apiWrite("POST", `/api/v1/stores/${storeId}/suppliers`, body, { key: idem.keyFor(JSON.stringify(body)) });
    setPending(false);
    if (!r.ok) return setError(r.error);
    idem.reset();
    form.reset();
    toast(t("orders.supplierAdded"));
    router.refresh();
  }

  return (
    <Form onSubmit={onSubmit} noValidate className="space-y-4">
      <ErrorBox error={error} />
      <Labeled id="s-name" label={t("common.supplierName")}>
        <input id="s-name" name="name" required maxLength={120} className="input" placeholder={t("orders.exampleRiversideWholesale")} />
      </Labeled>
      <div className="grid gap-4 sm:grid-cols-2">
        <Labeled id="s-phone" label={t("common.phoneNumber")} hint={t("orders.usedOnlyForCallsNeverShown")}>
          <input id="s-phone" name="phone" inputMode="tel" maxLength={30} className="input" />
        </Labeled>
        <Labeled id="s-zalo" label={t("common.zalo")} hint={t("orders.zaloNumberOrDisplayNameMay")}>
          <input id="s-zalo" name="zalo" maxLength={30} className="input" />
        </Labeled>
      </div>
      <Labeled id="s-channel" label={t("common.preferredContactChannel")}>
        <select id="s-channel" name="preferredChannel" defaultValue="PHONE" className="input">
          <option value="PHONE">{t("common.phoneCall")}</option>
          <option value="ZALO">{t("common.zalo")}</option>
          <option value="EMAIL">{t("common.email")}</option>
        </select>
      </Labeled>
      <details className="group rounded-xl border border-line-soft bg-canvas/60 px-4 py-3">
        <summary className="cursor-pointer text-[13.5px] font-[600]">{t("region.crossBorder")}</summary>
        <div className="grid gap-4 pb-2 pt-3 sm:grid-cols-2">
          <Labeled id="s-email" label={t("common.email")}>
            <input id="s-email" name="email" type="email" maxLength={254} className="input" />
          </Labeled>
      <Labeled id="s-country" label={t("region.country")}>
        <CountrySelect id="s-country" name="country" emptyLabel={t("region.notSet")} />
      </Labeled>
      <Labeled id="s-currency" label={t("region.usualCurrency")}>
        <select id="s-currency" name="currency" className="input">
          <option value="">{t("region.sameAsStore")}</option>
          <CurrencyOptions />
        </select>
      </Labeled>
      <Labeled id="s-language" label={t("region.messageLanguage")}>
        <select id="s-language" name="language" className="input">
          <option value="">{t("region.sameAsStore")}</option>
          <LanguageOptions />
        </select>
      </Labeled>
      <Labeled id="s-incoterm" label={t("region.incoterm")} hint={t("region.incotermHint")}>
        <select id="s-incoterm" name="incoterm" className="input">
          <option value="">{t("region.notSet")}</option>
          {INCOTERMS.map((x) => (
            <option key={x} value={x}>
              {x}
            </option>
          ))}
        </select>
      </Labeled>
        </div>
      </details>
      <Labeled id="s-terms" label={t("common.deliveryTerms")}>
        <input id="s-terms" name="deliveryTerms" maxLength={300} className="input" placeholder={t("orders.exampleSameDayDeliveryMinimumOrder")} />
      </Labeled>
      <Labeled id="s-notes" label={t("common.note")}>
        <textarea id="s-notes" name="notes" rows={2} maxLength={500} className="input" />
      </Labeled>
      <button type="submit" disabled={pending} className="btn btn-primary w-full sm:w-auto">
        {pending ? t("common.saving") : t("common.addSupplier")}
      </button>
    </Form>
  );
}
