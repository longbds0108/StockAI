"use client";

import { useI18n } from "@/lib/i18n/client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { Form } from "@/components/ui/Form";
import { useToast } from "@/components/ui/Toast";
import { INCOTERMS } from "@stockai/shared";
import { CountrySelect, LanguageOptions } from "../RegionFields";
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
    const fd = new FormData(e.currentTarget);
    const str = (k: string) => String(fd.get(k) ?? "").trim() || null;
    const body = {
      name: String(fd.get("name") ?? "").trim(),
      phone: str("phone"),
      zalo: str("zalo"),
      email: str("email"),
      country: str("country"),
      language: str("language"),
      incoterm: str("incoterm"),
      preferredChannel: String(fd.get("preferredChannel") ?? "PHONE"),
      deliveryTerms: str("deliveryTerms"),
      notes: str("notes"),
    };
    setPending(true);
    setError(null);
    const r = await apiWrite<{ id: string }>("POST", `/api/v1/stores/${storeId}/suppliers`, body, { key: idem.keyFor(JSON.stringify(body)) });
    if (!r.ok) {
      setPending(false);
      return setError(r.error);
    }
    idem.reset();
    toast(t("orders.supplierAdded"));
    // the button stays busy until the next page is there; an order needs this supplier's price, and that is entered on the supplier's own page
    router.push(`/app/suppliers/${r.data.id}`);
    router.refresh();
  }

  return (
    <Form onSubmit={onSubmit} noValidate className="space-y-4">
      <ErrorBox error={error} />
      <Labeled id="s-name" label={t("common.supplierName")}>
        <input id="s-name" name="name" required maxLength={120} className="input" placeholder={t("orders.exampleRiversideWholesale")} />
      </Labeled>
      <Labeled id="s-phone" label={t("common.phoneNumber")} hint={t("orders.usedOnlyForCallsNeverShown")}>
        <input id="s-phone" name="phone" inputMode="tel" maxLength={30} className="input" />
      </Labeled>
      <details className="group rounded-xl border border-line-soft bg-canvas/60 px-4 py-3" open={error?.code === "VALIDATION_FAILED" || undefined}>
        <summary className="cursor-pointer text-[13.5px] font-[600]">{t("supplier.moreDetails")}</summary>
        <div className="space-y-4 pb-2 pt-3">
          <Labeled id="s-channel" label={t("common.preferredContactChannel")}>
            <select id="s-channel" name="preferredChannel" defaultValue="PHONE" className="input">
              <option value="PHONE">{t("common.phoneCall")}</option>
              <option value="ZALO">{t("common.messagingApp")}</option>
              <option value="EMAIL">{t("common.email")}</option>
            </select>
          </Labeled>
          <Labeled id="s-zalo" label={t("common.messagingApp")} hint={t("orders.messagingAppHint")}>
            <input id="s-zalo" name="zalo" maxLength={30} className="input" />
          </Labeled>
          <Labeled id="s-email" label={t("common.email")}>
            <input id="s-email" name="email" type="email" maxLength={254} className="input" />
          </Labeled>
          <Labeled id="s-terms" label={t("common.deliveryTerms")}>
            <input id="s-terms" name="deliveryTerms" maxLength={300} className="input" placeholder={t("orders.exampleSameDayDeliveryMinimumOrder")} />
          </Labeled>
          <Labeled id="s-notes" label={t("common.note")}>
            <textarea id="s-notes" name="notes" rows={2} maxLength={500} className="input" />
          </Labeled>
          <p className="border-t border-line-soft pt-4 text-[13px] font-[600]">{t("supplier.abroad")}</p>
          <Labeled id="s-country" label={t("region.country")}>
            <CountrySelect id="s-country" name="country" emptyLabel={t("region.notSet")} />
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
              {INCOTERMS.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
          </Labeled>
        </div>
      </details>
      <button type="submit" disabled={pending} className="btn btn-primary w-full sm:w-auto">
        {pending ? t("common.saving") : t("common.addSupplier")}
      </button>
    </Form>
  );
}
