"use client";

import { useI18n } from "@/lib/i18n/client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { Form } from "@/components/ui/Form";
import { useToast } from "@/components/ui/Toast";
import { zonedTime } from "@stockai/shared";
import { CurrencyOptions } from "../RegionFields";
import { ErrorBox, INVALID_AMOUNT, Labeled } from "./shared";

type Product = { id: string; name: string; sku: string; baseUnit: string };

/** Adds or updates a catalog price. Each change is recorded in the price history on the server. */
export function CatalogForm({ storeId, supplierId, products, currency: initial }: { storeId: string; supplierId: string; products: Product[]; currency: string }) {
  const { t, fmt } = useI18n();
  const [currency, setCurrency] = useState(initial);
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const unitPriceMinor = fmt.parseMoney(String(fd.get("unitPrice") ?? ""), currency);
    if (unitPriceMinor === null) return setError(INVALID_AMOUNT);
    const body = {
      productId: String(fd.get("productId") ?? ""),
      currency,
      unitPriceMinor,
      moqUnits: String(fd.get("moqUnits") ?? "1").trim(),
      leadDays: String(fd.get("leadDays") ?? "1").trim(),
    };
    setPending(true);
    setError(null);
    const r = await apiWrite("PUT", `/api/v1/stores/${storeId}/suppliers/${supplierId}/catalog`, body, { key: idem.keyFor(JSON.stringify(body)) });
    setPending(false);
    if (!r.ok) return setError(r.error);
    idem.reset();
    toast(t("orders.purchasePriceSaved"));
    router.refresh();
  }

  if (products.length === 0) return <p className="text-[13px] text-muted">{t("orders.addProductsBeforeEnteringPrices")}</p>;
  return (
    <Form onSubmit={onSubmit} noValidate className="grid gap-4 sm:grid-cols-2">
      <ErrorBox error={error} />
      <div className="sm:col-span-2">
        <Labeled id="c-product" label={t("common.products")}>
          <select id="c-product" name="productId" required className="input" defaultValue={products[0]?.id}>
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.sku})
              </option>
            ))}
          </select>
        </Labeled>
      </div>
      <Labeled id="c-price" label={t("orders.purchasePricePerUnit", { currency: fmt.symbol(currency) })}>
        <input id="c-price" name="unitPrice" inputMode="decimal" required className="input" />
      </Labeled>
      <Labeled id="c-currency" label={t("region.priceCurrency")}>
        <select id="c-currency" className="input" value={currency} onChange={(e) => setCurrency(e.target.value)}>
          <CurrencyOptions />
        </select>
      </Labeled>
      <Labeled id="c-moq" label={t("orders.minimumOrderQuantity")}>
        <input id="c-moq" name="moqUnits" inputMode="numeric" defaultValue="1" className="input" />
      </Labeled>
      <Labeled id="c-lead" label={t("common.deliveryDays")}>
        <input id="c-lead" name="leadDays" inputMode="numeric" defaultValue="2" className="input" />
      </Labeled>
      <div className="flex items-end">
        <button type="submit" disabled={pending} className="btn btn-primary w-full sm:w-auto">
          {pending ? t("common.saving") : t("orders.savePrice")}
        </button>
      </div>
    </Form>
  );
}

/** Last second of a calendar day where the store is. */
const endOfDay = (ymd: string, timeZone: string) => {
  const d = zonedTime(ymd, "23:59", timeZone);
  return Number.isNaN(d.getTime()) ? ymd : new Date(d.getTime() + 59_000).toISOString();
};

type CatalogLine = { productId: string; productName: string; sku: string; baseUnit: string; unitPriceMinor: string; currency: string; moqUnits: number; leadDays: number };
type RowState = { on: boolean; price: string; moq: string; lead: string };

/** A draft quote from the supplier's catalog. Only a confirmed quote can price an order. */
export function QuoteForm({ storeId, supplierId, catalog, defaultExpiry, currency: initial }: { storeId: string; supplierId: string; catalog: CatalogLine[]; defaultExpiry: string; currency: string }) {
  const { t, fmt, timezone } = useI18n();
  // one quote has one currency; a catalog price in another currency is not carried over
  const [currency, setCurrency] = useState(() => (catalog.some((c) => c.currency === initial) ? initial : (catalog[0]?.currency ?? initial)));
  const priceIn = (c: CatalogLine, cur: string) => (c.currency === cur ? fmt.moneyInput(c.unitPriceMinor, cur) : "");
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [rows, setRows] = useState<Record<string, RowState>>(() =>
    Object.fromEntries(catalog.map((c) => [c.productId, { on: c.currency === currency, price: priceIn(c, currency), moq: String(c.moqUnits), lead: String(c.leadDays) }])),
  );

  const set = (id: string, patch: Partial<RowState>) => setRows((r) => ({ ...r, [id]: { ...r[id]!, ...patch } }));

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const amounts = Object.fromEntries(catalog.map((c) => [c.productId, fmt.parseMoney(rows[c.productId]!.price, currency)]));
    const shippingFeeMinor = fmt.parseMoney(String(fd.get("shippingFee") ?? "").trim() || "0", currency);
    if (shippingFeeMinor === null || catalog.some((c) => rows[c.productId]?.on && amounts[c.productId] === null)) return setError(INVALID_AMOUNT);
    const lines = catalog
      .filter((c) => rows[c.productId]?.on)
      .map((c) => ({
        productId: c.productId,
        unitPriceMinor: amounts[c.productId],
        moqUnits: rows[c.productId]!.moq.trim(),
        leadDays: rows[c.productId]!.lead.trim(),
      }));
    const expiry = String(fd.get("expiry") ?? "");
    const body = {
      supplierId,
      expiresAt: endOfDay(expiry, timezone),
      currency,
      shippingFeeMinor,
      deliveryTerms: String(fd.get("deliveryTerms") ?? "").trim() || null,
      note: String(fd.get("note") ?? "").trim() || null,
      lines,
    };
    setPending(true);
    setError(null);
    const r = await apiWrite("POST", `/api/v1/stores/${storeId}/quotes`, body, { key: idem.keyFor(JSON.stringify(body)) });
    setPending(false);
    if (!r.ok) return setError(r.error);
    idem.reset();
    toast(t("orders.draftQuoteCreatedCheckItAnd"));
    router.refresh();
  }

  return (
    <Form onSubmit={onSubmit} noValidate className="space-y-4">
      <ErrorBox error={error} />
      <div className="sm:w-72">
        <Labeled id="q-currency" label={t("region.quoteCurrency")} hint={t("region.quoteCurrencyHint")}>
          <select
            id="q-currency"
            className="input"
            value={currency}
            onChange={(e) => {
              const next = e.target.value;
              setCurrency(next);
              setRows((r) => Object.fromEntries(catalog.map((c) => [c.productId, { ...r[c.productId]!, price: priceIn(c, next) }])));
            }}
          >
            <CurrencyOptions />
          </select>
        </Labeled>
      </div>
      <div className="overflow-x-auto">
        <table className="data-table">
          <thead>
            <tr>
              <th>{t("orders.includeInQuote")}</th>
              <th>{t("common.products")}</th>
              <th className="text-right">{t("orders.price", { currency: fmt.symbol(currency) })}</th>
              <th className="text-right">{t("common.minimum")}</th>
              <th className="text-right">{t("common.deliveryDays")}</th>
            </tr>
          </thead>
          <tbody>
            {catalog.map((c) => {
              const r = rows[c.productId]!;
              return (
                <tr key={c.productId}>
                  <td>
                    <input type="checkbox" aria-label={t("orders.includeInTheQuote", { productName: c.productName })} checked={r.on} onChange={(e) => set(c.productId, { on: e.target.checked })} />
                  </td>
                  <td>{c.productName}</td>
                  <td className="text-right">
                    <input aria-label={t("orders.priceOf", { productName: c.productName })} inputMode="decimal" className="input w-32 text-right" value={r.price} onChange={(e) => set(c.productId, { price: e.target.value })} />
                  </td>
                  <td className="text-right">
                    <input aria-label={t("orders.minimumFor", { productName: c.productName })} inputMode="numeric" className="input w-24 text-right" value={r.moq} onChange={(e) => set(c.productId, { moq: e.target.value })} />
                  </td>
                  <td className="text-right">
                    <input aria-label={t("orders.deliveryDaysFor", { productName: c.productName })} inputMode="numeric" className="input w-24 text-right" value={r.lead} onChange={(e) => set(c.productId, { lead: e.target.value })} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Labeled id="q-expiry" label={t("common.quoteValidUntil")} hint={t("orders.atMost180Days")}>
          <input id="q-expiry" name="expiry" type="date" required defaultValue={defaultExpiry} className="input" />
        </Labeled>
        <Labeled id="q-ship" label={t("common.shippingFee", { currency: fmt.symbol(currency) })}>
          <input id="q-ship" name="shippingFee" inputMode="decimal" defaultValue="0" className="input" />
        </Labeled>
        <Labeled id="q-terms" label={t("orders.deliveryTerms")}>
          <input id="q-terms" name="deliveryTerms" maxLength={300} className="input" />
        </Labeled>
      </div>
      <button type="submit" disabled={pending} className="btn btn-primary w-full sm:w-auto">
        {pending ? t("common.saving") : t("orders.createDraftQuote")}
      </button>
    </Form>
  );
}

/** Confirms a draft quote. Uses the quote version (If-Match) so a stale screen cannot confirm an old draft. */
export function QuoteConfirmButton({ storeId, quoteId, version }: { storeId: string; quoteId: string; version: number }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  async function confirm() {
    setPending(true);
    setError(null);
    const r = await apiWrite("POST", `/api/v1/stores/${storeId}/quotes/${quoteId}/confirm`, {}, { key: idem.keyFor(quoteId), ifMatch: version });
    setPending(false);
    if (!r.ok) return setError(r.error);
    idem.reset();
    toast(t("orders.quoteConfirmed"));
    router.refresh();
  }
  return (
    <div className="flex flex-col items-end gap-1">
      <button type="button" onClick={confirm} disabled={pending} className="btn btn-ghost btn-sm">
        {pending ? t("orders.confirming") : t("orders.confirmQuote")}
      </button>
      {error ? <ErrorBox error={error} /> : null}
    </div>
  );
}
