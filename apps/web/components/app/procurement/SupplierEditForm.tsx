"use client";

import { useI18n } from "@/lib/i18n/client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { Form } from "@/components/ui/Form";
import { useToast } from "@/components/ui/Toast";
import { CHANNEL_LABEL } from "@/lib/i18n/procurement";
import { INCOTERMS } from "@stockai/shared";
import { CountrySelect, CurrencyOptions, LanguageOptions } from "../RegionFields";
import { ErrorBox, Labeled } from "./shared";

export type SupplierEditable = {
  id: string;
  name: string;
  phone: string | null;
  zalo: string | null;
  email: string | null;
  country: string | null;
  currency: string | null;
  language: string | null;
  incoterm: string | null;
  preferredChannel: string;
  deliveryTerms: string | null;
  notes: string | null;
  status: string;
  trusted: boolean;
  version: number;
};

/** Edit a supplier's details. The version is sent as If-Match: a change made elsewhere is refused, not overwritten. */
export function SupplierEditForm({ storeId, supplier }: { storeId: string; supplier: SupplierEditable }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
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
      status: (String(fd.get("status") ?? "ACTIVE") as "ACTIVE" | "INACTIVE"),
      trusted: fd.get("trusted") === "on",
    };
    setPending(true);
    setError(null);
    const r = await apiWrite("PATCH", `/api/v1/stores/${storeId}/suppliers/${supplier.id}`, body, {
      key: idem.keyFor(JSON.stringify(body)),
      ifMatch: supplier.version,
    });
    setPending(false);
    if (!r.ok) return setError(r.error);
    idem.reset();
    toast(t("orders.supplierDetailsSaved"));
    router.refresh();
  }

  return (
    <Form onSubmit={onSubmit} noValidate className="grid gap-4 sm:grid-cols-2">
      <ErrorBox error={error} />
      <Labeled id="se-name" label={t("common.supplierName")}>
        <input id="se-name" name="name" required maxLength={120} defaultValue={supplier.name} className="input" />
      </Labeled>
      <Labeled id="se-phone" label={t("common.phoneNumber")}>
        <input id="se-phone" name="phone" maxLength={30} defaultValue={supplier.phone ?? ""} className="input" />
      </Labeled>
      <Labeled id="se-zalo" label={t("common.zalo")}>
        <input id="se-zalo" name="zalo" maxLength={30} defaultValue={supplier.zalo ?? ""} className="input" />
      </Labeled>
      <Labeled id="se-email" label={t("common.email")}>
        <input id="se-email" name="email" type="email" maxLength={254} defaultValue={supplier.email ?? ""} className="input" />
      </Labeled>
      <Labeled id="se-channel" label={t("common.preferredContactChannel")}>
        <select id="se-channel" name="preferredChannel" defaultValue={supplier.preferredChannel} className="input">
          {Object.entries(CHANNEL_LABEL).map(([k, label]) => (
            <option key={k} value={k}>
              {t(label)}
            </option>
          ))}
        </select>
      </Labeled>
      <Labeled id="se-terms" label={t("common.deliveryTerms")}>
        <input id="se-terms" name="deliveryTerms" maxLength={300} defaultValue={supplier.deliveryTerms ?? ""} className="input" />
      </Labeled>
      <Labeled id="se-country" label={t("region.country")}>
        <CountrySelect id="se-country" name="country" emptyLabel={t("region.notSet")} defaultValue={supplier.country ?? ""} />
      </Labeled>
      <Labeled id="se-currency" label={t("region.usualCurrency")}>
        <select id="se-currency" name="currency" className="input" defaultValue={supplier.currency ?? ""}>
          <option value="">{t("region.sameAsStore")}</option>
          <CurrencyOptions />
        </select>
      </Labeled>
      <Labeled id="se-language" label={t("region.messageLanguage")}>
        <select id="se-language" name="language" className="input" defaultValue={supplier.language ?? ""}>
          <option value="">{t("region.sameAsStore")}</option>
          <LanguageOptions />
        </select>
      </Labeled>
      <Labeled id="se-incoterm" label={t("region.incoterm")} hint={t("region.incotermHint")}>
        <select id="se-incoterm" name="incoterm" className="input" defaultValue={supplier.incoterm ?? ""}>
          <option value="">{t("region.notSet")}</option>
          {INCOTERMS.map((x) => (
            <option key={x} value={x}>
              {x}
            </option>
          ))}
        </select>
      </Labeled>
      <Labeled id="se-status" label={t("common.status")}>
        <select id="se-status" name="status" defaultValue={supplier.status} className="input">
          <option value="ACTIVE">{t("common.active2")}</option>
          <option value="INACTIVE">{t("orders.stopWorkingTogetherNoNewOrders")}</option>
        </select>
      </Labeled>
      <Labeled id="se-notes" label={t("orders.internalNotes")}>
        <input id="se-notes" name="notes" maxLength={500} defaultValue={supplier.notes ?? ""} className="input" />
      </Labeled>
      <label className="flex items-center gap-2 self-end text-[13px]">
        <input type="checkbox" name="trusted" defaultChecked={supplier.trusted} />
        {t("orders.markAsTrustedYourOwnDecision")}
      </label>
      <div className="sm:col-span-2">
        <button type="submit" disabled={pending} className="btn btn-ghost">
          {pending ? t("common.saving") : t("orders.saveDetails")}
        </button>
      </div>
    </Form>
  );
}
