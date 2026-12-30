"use client";

import { useI18n } from "@/lib/i18n/client";
import { useState } from "react";
import { useRouter } from "@/lib/client/router";
import { Form } from "@/components/ui/Form";
import { apiWrite, fieldErrors, useIdempotencyKey, type ApiError } from "@/lib/client/api";

export type ForecastSettings = {
  id: string;
  version: number;
  leadDays: number;
  safetyStock: number;
  moq: number | null;
  reviewDays: number;
  minQty: number | null;
  maxQty: number | null;
};

/**
 * The inputs that the forecast cannot know from sales: lead time, owner safety stock, MOQ, review cycle.
 * Saved through the product PATCH with If-Match, so a change made elsewhere is refused instead of overwritten.
 */
export function ProductSettingsForm({ storeId, settings }: { storeId: string; settings: ForecastSettings }) {
  const { t } = useI18n();
  const router = useRouter();
  const key = useIdempotencyKey();
  const [vals, setVals] = useState({
    leadDays: String(settings.leadDays),
    safetyStock: String(settings.safetyStock),
    moq: settings.moq === null ? "" : String(settings.moq),
    reviewDays: String(settings.reviewDays),
    minQty: settings.minQty === null ? "" : String(settings.minQty),
    maxQty: settings.maxQty === null ? "" : String(settings.maxQty),
  });
  const [version, setVersion] = useState(settings.version);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [saved, setSaved] = useState(false);

  const toInt = (s: string) => (s.trim() === "" ? NaN : Number(s));
  const body = {
    leadDays: toInt(vals.leadDays),
    safetyStock: toInt(vals.safetyStock),
    moq: vals.moq.trim() === "" ? null : toInt(vals.moq),
    reviewDays: toInt(vals.reviewDays),
    minQty: vals.minQty.trim() === "" ? null : toInt(vals.minQty),
    maxQty: vals.maxQty.trim() === "" ? null : toInt(vals.maxQty),
  };
  const fe = fieldErrors(error ?? undefined);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    setSaved(false);
    const payload = JSON.stringify(body);
    const r = await apiWrite<{ version: number }>(
      "PATCH",
      `/api/v1/stores/${storeId}/products/${settings.id}`,
      body,
      { key: key.keyFor(payload), ifMatch: version },
    );
    setPending(false);
    if (!r.ok) {
      if (r.error.code === "VERSION_CONFLICT" || r.error.code === "PRECONDITION_FAILED") {
        setError({ code: r.error.code, message: t("forecast.thisProductWasJustEditedElsewhere") });
      } else setError(r.error);
      return;
    }
    setVersion(r.data.version);
    key.reset();
    setSaved(true);
    router.refresh();
  }

  const field = "input";
  return (
    <Form onSubmit={save} className="grid grid-cols-2 gap-3 sm:grid-cols-4" noValidate>
      <label className="flex flex-col gap-1 text-[13px]">
        <span className="text-muted">{t("forecast.deliveryTimeDays")}</span>
        <input className={field} inputMode="numeric" value={vals.leadDays} onChange={(e) => setVals({ ...vals, leadDays: e.target.value })} aria-invalid={!!fe.leadDays} />
      </label>
      <label className="flex flex-col gap-1 text-[13px]">
        <span className="text-muted">{t("forecast.safetyStockUnits")}</span>
        <input className={field} inputMode="numeric" value={vals.safetyStock} onChange={(e) => setVals({ ...vals, safetyStock: e.target.value })} aria-invalid={!!fe.safetyStock} />
      </label>
      <label className="flex flex-col gap-1 text-[13px]">
        <span className="text-muted">{t("forecast.minimumOrderQuantityLeaveBlankIf")}</span>
        <input className={field} inputMode="numeric" value={vals.moq} onChange={(e) => setVals({ ...vals, moq: e.target.value })} aria-invalid={!!fe.moq} />
      </label>
      <label className="flex flex-col gap-1 text-[13px]">
        <span className="text-muted">{t("forecast.orderingCycleDays")}</span>
        <input className={field} inputMode="numeric" value={vals.reviewDays} onChange={(e) => setVals({ ...vals, reviewDays: e.target.value })} aria-invalid={!!fe.reviewDays} />
      </label>
      <label className="flex flex-col gap-1 text-[13px]">
        <span className="text-muted">{t("forecast.minStockField")}</span>
        <input className={field} inputMode="numeric" value={vals.minQty} onChange={(e) => setVals({ ...vals, minQty: e.target.value })} aria-invalid={!!fe.minQty} />
      </label>
      <label className="flex flex-col gap-1 text-[13px]">
        <span className="text-muted">{t("forecast.maxStockField")}</span>
        <input className={field} inputMode="numeric" value={vals.maxQty} onChange={(e) => setVals({ ...vals, maxQty: e.target.value })} aria-invalid={!!fe.maxQty} />
      </label>
      <div className="col-span-2 flex flex-wrap items-center gap-3 sm:col-span-4">
        <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>{pending ? t("common.saving") : t("forecast.saveSettings")}</button>
        {saved && <span role="status" className="badge badge-success">{t("forecast.savedPressRecalculateForecastToApply")}</span>}
        {error && <span className="alert-error text-[13px]">{error.message}</span>}
      </div>
    </Form>
  );
}
