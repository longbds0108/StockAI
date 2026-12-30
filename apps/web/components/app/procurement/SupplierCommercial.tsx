"use client";

import { useI18n } from "@/lib/i18n/client";
import { useState } from "react";
import { useRouter } from "@/lib/client/router";
import { apiUpload, apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { FILE_REJECT_LABEL } from "@/lib/i18n/labels";
import { QUOTE_WARNING } from "@/lib/i18n/procurement";
import { Form } from "@/components/ui/Form";
import { useToast } from "@/components/ui/Toast";
import { zonedTime } from "@stockai/shared";
import { ErrorBox, INVALID_AMOUNT, Labeled } from "./shared";

type Product = { id: string; name: string; sku: string; baseUnit: string };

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

/** The supplier's prices: typed in, or filled from a message or photo and checked by a person. One table, one button. */
export function QuoteDraft({ storeId, supplierId, catalog, products, canConfirm, defaultExpiry }: { storeId: string; supplierId: string; catalog: CatalogLine[]; products: Product[]; canConfirm: boolean; defaultExpiry: string }) {
  const { t } = useI18n();
  const [reading, setReading] = useState<{ n: number; value: Reading | null }>({ n: 0, value: null });
  return (
    <div className="space-y-5">
      <QuoteForm key={reading.n} storeId={storeId} supplierId={supplierId} catalog={catalog} products={products} canConfirm={canConfirm} defaultExpiry={defaultExpiry} reading={reading.value} onSaved={() => setReading((r) => ({ n: r.n + 1, value: null }))} />
      <details className="rounded-[14px] border border-line-soft px-4 py-3" open={reading.value !== null || undefined}>
        <summary className="cursor-pointer text-[13.5px] font-[580]">{t("qread.orRead")}</summary>
        <div className="pb-1 pt-4"><QuoteReader storeId={storeId} onRead={(value) => setReading((r) => ({ n: r.n + 1, value }))} /></div>
      </details>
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
    <div>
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

/** With more products than this, the ones without a price are added one by one instead of filling the screen. */
const SHOW_ALL = 8;

/** One row per product; a row with a price is part of the quote. Only a confirmed quote can price an order, and pressing the button is that confirmation. */
function QuoteForm({ storeId, supplierId, catalog: known, products, canConfirm, defaultExpiry, reading, onSaved }: { storeId: string; supplierId: string; catalog: CatalogLine[]; products: Product[]; canConfirm: boolean; defaultExpiry: string; reading: Reading | null; onSaved: () => void }) {
  const { t, fmt, timezone, currency } = useI18n();
  // a catalog price from before USDC is not carried over
  const priceOf = (c: CatalogLine) => (c.currency === currency ? fmt.moneyInput(c.unitPriceMinor, currency) : "");
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const found = new Map((reading?.quote.lines ?? []).map((l) => [l.productId, l]));
  const all: CatalogLine[] = [
    ...known,
    ...products.filter((p) => !known.some((c) => c.productId === p.id)).map((p) => ({ productId: p.id, productName: p.name, sku: p.sku, baseUnit: p.baseUnit, unitPriceMinor: "0", currency: "", moqUnits: 1, leadDays: 2 })),
  ];
  const [added, setAdded] = useState<string[]>([]);
  const isKnown = (id: string) => known.some((c) => c.productId === id);
  const catalog = all.length <= SHOW_ALL ? all : all.filter((c) => isKnown(c.productId) || found.has(c.productId) || added.includes(c.productId));
  const hidden = all.filter((c) => !catalog.includes(c));
  const [rows, setRows] = useState<Record<string, RowState>>(() =>
    Object.fromEntries(
      all.map((c) => {
        const l = found.get(c.productId);
        // after a reading only what it found is ticked; a price it could not read stays empty and is never the old one
        const price = reading ? (l?.unitPriceMinor ? fmt.moneyInput(l.unitPriceMinor, currency) : l ? "" : priceOf(c)) : priceOf(c);
        return [c.productId, { on: reading ? l !== undefined : price !== "", price, moq: String(l?.moqUnits ?? c.moqUnits), lead: String(l?.leadDays ?? c.leadDays) }];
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
    if (lines.length === 0) return setError({ code: "QUOTE_EMPTY", message: "" });
    setPending(true);
    setError(null);
    const r = await apiWrite<{ id: string; version: number }>("POST", `/api/v1/stores/${storeId}/quotes`, body, { key: idem.keyFor(JSON.stringify(body)) });
    if (!r.ok) {
      setPending(false);
      return setError(r.error);
    }
    idem.reset();
    const c = canConfirm ? await apiWrite("POST", `/api/v1/stores/${storeId}/quotes/${r.data.id}/confirm`, {}, { key: crypto.randomUUID(), ifMatch: r.data.version }) : null;
    setPending(false);
    // a saved draft that was not confirmed stays in the list above, with its own button
    if (c && !c.ok) toast(fmt.error(c.error.code), "error");
    else toast(t(c ? "quote.saved" : "orders.draftQuoteCreatedCheckItAnd"));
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
        <table className="data-table is-stacked">
          <thead>
            <tr>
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
                    <label className="flex items-start gap-2.5">
                      <input type="checkbox" className="mt-1" aria-label={t("orders.includeInTheQuote", { productName: c.productName })} checked={r.on} onChange={(e) => set(c.productId, { on: e.target.checked })} />
                      <span>
                        {c.productName}
                        {found.has(c.productId) ? <span className="mt-0.5 block max-w-80 text-[12px] font-[450] text-muted">“{found.get(c.productId)!.text}”</span> : null}
                        {found.get(c.productId)?.warnings.map((w) => <span key={w} className="block text-[12px] font-[450] text-warning-ink">{t(QUOTE_WARNING[w] ?? w)}</span>)}
                      </span>
                    </label>
                  </td>
                  <td data-label={`${t("orders.price", { currency: fmt.symbol(currency) })} / ${fmt.unit(c.baseUnit)}`} className="text-right">
                    <input aria-label={t("orders.priceOf", { productName: c.productName })} inputMode="decimal" className="input w-32 text-right" value={r.price} onChange={(e) => set(c.productId, { price: e.target.value, on: e.target.value.trim() !== "" })} />
                  </td>
                  <td data-label={t("common.minimum")} className="text-right">
                    <input aria-label={t("orders.minimumFor", { productName: c.productName })} inputMode="numeric" className="input w-24 text-right" value={r.moq} onChange={(e) => set(c.productId, { moq: e.target.value })} />
                  </td>
                  <td data-label={t("common.deliveryDays")} className="text-right">
                    <input aria-label={t("orders.deliveryDaysFor", { productName: c.productName })} inputMode="numeric" className="input w-24 text-right" value={r.lead} onChange={(e) => set(c.productId, { lead: e.target.value })} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {hidden.length > 0 && (
        <Labeled id="q-add" label={t("quote.addProduct")}>
          <select id="q-add" className="input" value="" onChange={(e) => setAdded((a) => [...a, e.target.value])}>
            <option value="" disabled>{t("quote.pickProduct")}</option>
            {hidden.map((p) => <option key={p.productId} value={p.productId}>{p.productName} ({p.sku})</option>)}
          </select>
        </Labeled>
      )}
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
        {t(pending ? "common.saving" : canConfirm ? "quote.save" : "orders.createDraftQuote")}
      </button>
      <p className="hint">{t(canConfirm ? "quote.saveHint" : "orders.aDraftQuoteMustBeConfirmed")}</p>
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
