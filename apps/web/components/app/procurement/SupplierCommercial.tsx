"use client";

import { useI18n } from "@/lib/i18n/client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiUpload, apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { FILE_REJECT_LABEL } from "@/lib/i18n/labels";
import { QUOTE_WARNING } from "@/lib/i18n/procurement";
import { Form } from "@/components/ui/Form";
import { useToast } from "@/components/ui/Toast";
import { zonedTime } from "@stockai/shared";
import { ErrorBox, INVALID_AMOUNT, Labeled } from "./shared";

type Product = { id: string; name: string; sku: string; baseUnit: string };

/** Adds or updates a catalog price. Each change is recorded in the price history on the server. */
export function CatalogForm({ storeId, supplierId, products }: { storeId: string; supplierId: string; products: Product[] }) {
  const { t, fmt, currency } = useI18n();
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

type ReadLine = { productId: string; productName: string; sku: string; baseUnit: string; text: string; unitPriceMinor: string | null; moqUnits: number | null; leadDays: number | null; warnings: string[] };
type ReadQuote = { lines: ReadLine[]; shippingFeeMinor: string | null; validUntil: string | null; unmatched: string[] };
type Reading = { quote: ReadQuote; source: "MESSAGE" | "DOCUMENT"; documentId: string | null };

/** A draft quote: typed in, or filled from a supplier's message or photo and checked by a person. */
export function QuoteDraft({ storeId, supplierId, catalog, defaultExpiry }: { storeId: string; supplierId: string; catalog: CatalogLine[]; defaultExpiry: string }) {
  const { t } = useI18n();
  const [reading, setReading] = useState<{ n: number; value: Reading } | null>(null);
  return (
    <div className="space-y-5">
      <QuoteReader storeId={storeId} onRead={(value) => setReading((r) => ({ n: (r?.n ?? 0) + 1, value }))} />
      {catalog.length > 0 || (reading && reading.value.quote.lines.length > 0) ? (
        <QuoteForm key={reading?.n ?? 0} storeId={storeId} supplierId={supplierId} catalog={catalog} defaultExpiry={defaultExpiry} reading={reading?.value ?? null} onSaved={() => setReading(null)} />
      ) : (
        <p className="text-[13px] text-muted">{t("qread.orPrices")}</p>
      )}
    </div>
  );
}

const PHOTO_WAIT_MS = 120_000;

/** Reads a pasted message, or a photo through the same recognition as invoices. Only fills in the form. */
function QuoteReader({ storeId, onRead }: { storeId: string; onRead: (r: Reading) => void }) {
  const { t, fmt } = useI18n();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<"" | "text" | "photo">("");
  const [problem, setProblem] = useState<string | null>(null);

  async function read(body: { text: string } | { documentId: string }) {
    const r = await apiWrite<ReadQuote>("POST", `/api/v1/stores/${storeId}/quotes/read`, body, { key: crypto.randomUUID() });
    if (!r.ok) return setProblem(fmt.error(r.error.code));
    if (r.data.lines.length === 0) return setProblem(t("qread.nothing"));
    const documentId = "documentId" in body ? body.documentId : null;
    onRead({ quote: r.data, source: documentId ? "DOCUMENT" : "MESSAGE", documentId });
  }

  async function readText() {
    setBusy("text");
    setProblem(null);
    await read({ text });
    setBusy("");
  }

  async function readPhoto(file: File | undefined) {
    if (!file) return;
    setBusy("photo");
    setProblem(null);
    const up = await apiUpload<{ id: string }>(storeId, file, { purpose: "INVOICE", key: crypto.randomUUID(), fields: { source: "UPLOAD" } });
    const details = up.ok || Array.isArray(up.error.details) ? undefined : up.error.details;
    const id = up.ok ? up.data.id : details?.documentId;
    if (!id) {
      setProblem(up.ok ? null : details?.reason && FILE_REJECT_LABEL[details.reason] ? t(FILE_REJECT_LABEL[details.reason]!) : fmt.error(up.error.code));
      return setBusy("");
    }
    const until = Date.now() + PHOTO_WAIT_MS;
    let status = "QUEUED";
    while (status === "QUEUED" || status === "PROCESSING") {
      if (Date.now() > until) {
        setProblem(t("qread.photoSlow"));
        return setBusy("");
      }
      await new Promise((r) => setTimeout(r, 2000));
      const res = await fetch(`/api/v1/stores/${storeId}/documents/${id}`, { credentials: "same-origin" }).then((r) => r.json()).catch(() => null);
      status = res?.data?.status ?? status;
    }
    if (status === "NEEDS_REVIEW") await read({ documentId: id });
    else setProblem(t(status === "FAILED" ? "qread.photoFailed" : "qread.photoUsed"));
    setBusy("");
  }

  return (
    <div className="rounded-[14px] border border-line-soft p-4">
      <Labeled id="qr-text" label={t("qread.title")} hint={t("qread.hint")}>
        <textarea id="qr-text" className="input min-h-24" maxLength={10_000} value={text} placeholder={t("qread.placeholder")} onChange={(e) => setText(e.target.value)} />
      </Labeled>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy !== "" || !text.trim()} onClick={readText}>
          {t(busy === "text" ? "qread.reading" : "qread.readMessage")}
        </button>
        <label className={`btn btn-ghost btn-sm ${busy !== "" ? "pointer-events-none opacity-60" : "cursor-pointer"}`}>
          {t(busy === "photo" ? "qread.reading" : "qread.readPhoto")}
          <input type="file" className="sr-only" accept="image/jpeg,image/png,image/webp,application/pdf" disabled={busy !== ""} onChange={(e) => { void readPhoto(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
      </div>
      {problem ? <p role="alert" className="field-error mt-3">{problem}</p> : null}
    </div>
  );
}

/** Lines from the supplier's catalog, and products found by the reader. Only a confirmed quote can price an order. */
function QuoteForm({ storeId, supplierId, catalog: known, defaultExpiry, reading, onSaved }: { storeId: string; supplierId: string; catalog: CatalogLine[]; defaultExpiry: string; reading: Reading | null; onSaved: () => void }) {
  const { t, fmt, timezone, currency } = useI18n();
  // a catalog price from before USDC is not carried over
  const priceOf = (c: CatalogLine) => (c.currency === currency ? fmt.moneyInput(c.unitPriceMinor, currency) : "");
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const found = new Map((reading?.quote.lines ?? []).map((l) => [l.productId, l]));
  const catalog: CatalogLine[] = [
    ...known,
    ...[...found.values()].filter((l) => !known.some((c) => c.productId === l.productId)).map((l) => ({ ...l, unitPriceMinor: l.unitPriceMinor ?? "0", currency: l.unitPriceMinor ? currency : "", moqUnits: 1, leadDays: 2 })),
  ];
  const [rows, setRows] = useState<Record<string, RowState>>(() =>
    Object.fromEntries(
      catalog.map((c) => {
        const l = found.get(c.productId);
        // after a reading only what it found is ticked; a price it could not read stays empty and is never the old one
        const price = reading ? (l?.unitPriceMinor ? fmt.moneyInput(l.unitPriceMinor, currency) : l ? "" : priceOf(c)) : priceOf(c);
        return [c.productId, { on: reading ? l !== undefined : c.currency === currency, price, moq: String(l?.moqUnits ?? c.moqUnits), lead: String(l?.leadDays ?? c.leadDays) }];
      }),
    ),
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
      source: reading?.source ?? "MANUAL",
      sourceDocumentId: reading?.documentId ?? null,
      lines,
    };
    setPending(true);
    setError(null);
    const r = await apiWrite("POST", `/api/v1/stores/${storeId}/quotes`, body, { key: idem.keyFor(JSON.stringify(body)) });
    setPending(false);
    if (!r.ok) return setError(r.error);
    idem.reset();
    toast(t("orders.draftQuoteCreatedCheckItAnd"));
    onSaved();
    router.refresh();
  }

  return (
    <Form onSubmit={onSubmit} noValidate className="space-y-4">
      <ErrorBox error={error} />
      {reading ? (
        <div className="alert-info" role="status">
          <p className="font-[580]">{t("qread.check")}</p>
          {reading.quote.unmatched.length > 0 ? <p className="mt-1">{t("qread.unmatched", { lines: reading.quote.unmatched.join(" · ") })}</p> : null}
        </div>
      ) : null}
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
                  <td>
                    {c.productName}
                    {found.has(c.productId) ? <p className="mt-0.5 max-w-80 text-[12px] text-muted">“{found.get(c.productId)!.text}”</p> : null}
                    {found.get(c.productId)?.warnings.map((w) => <p key={w} className="text-[12px] text-warning-ink">{t(QUOTE_WARNING[w] ?? w)}</p>)}
                  </td>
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
          <input id="q-expiry" name="expiry" type="date" required defaultValue={reading?.quote.validUntil ?? defaultExpiry} className="input" />
        </Labeled>
        <Labeled id="q-ship" label={t("common.shippingFee", { currency: fmt.symbol(currency) })}>
          <input id="q-ship" name="shippingFee" inputMode="decimal" defaultValue={reading?.quote.shippingFeeMinor ? fmt.moneyInput(reading.quote.shippingFeeMinor, currency) : "0"} className="input" />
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
