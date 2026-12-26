"use client";

import { useI18n } from "@/lib/i18n/client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Form } from "@/components/ui/Form";
import { apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { ErrorBox, Labeled } from "./shared";

type QuoteLine = { productId: string; productName: string; sku: string; baseUnit: string; unitPriceMinor: string; moqUnits: number; leadDays: number };
export type ConfirmedQuote = { id: string; supplierId: string; supplierName: string; expiresAt: string; currency: string; lines: QuoteLine[] };

/**
 * Creates a draft order priced from one confirmed quote. Nothing is sent to the supplier here:
 * the owner submits, approves, and then sends the confirmation link.
 */
export function NewOrderForm({ storeId, quotes, defaultDate, startWith, suggested }: { storeId: string; quotes: ConfirmedQuote[]; defaultDate: string; startWith?: string; suggested?: Record<string, number> }) {
  const { t, fmt } = useI18n();
  const router = useRouter();
  const idem = useIdempotencyKey();
  const [quoteId, setQuoteId] = useState((quotes.find((q) => q.id === startWith) ?? quotes[0])?.id ?? "");
  const quote = quotes.find((q) => q.id === quoteId);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<"draft" | "forecast" | null>(null);
  const [error, setError] = useState<ApiError | null>(null);

  const filled = suggested !== undefined && quoteId === startWith;
  const qtyOf = (l: QuoteLine) => qty[l.productId] ?? String(filled ? (suggested[l.productId] ?? 0) : l.moqUnits);

  /** what is typed so far; null while a quantity is not a whole number */
  const goodsMinor = quote?.lines.reduce<bigint | null>((sum, l) => (sum !== null && /^\d{1,9}$/.test(qtyOf(l).trim()) ? sum + BigInt(qtyOf(l).trim()) * BigInt(l.unitPriceMinor) : null), 0n) ?? null;

  async function send(kind: "draft" | "forecast", form: HTMLFormElement | null) {
    if (!quote) return;
    const fd = new FormData(form ?? undefined);
    const expected = String(fd.get("expectedDeliveryDate") ?? "") || null;
    const note = String(fd.get("note") ?? "").trim() || null;
    const url = kind === "draft" ? `/api/v1/stores/${storeId}/orders` : `/api/v1/stores/${storeId}/orders/from-forecast`;
    const body =
      kind === "draft"
        ? {
            supplierId: quote.supplierId,
            quoteId: quote.id,
            lines: quote.lines.map((l) => ({ productId: l.productId, qtyOrdered: qtyOf(l).trim() })).filter((l) => Number(l.qtyOrdered) > 0),
            expectedDeliveryDate: expected,
            note,
          }
        : { supplierId: quote.supplierId, quoteId: quote.id };
    setPending(kind);
    setError(null);
    const r = await apiWrite<{ id: string }>("POST", url, body, { key: idem.keyFor(JSON.stringify({ kind, body })) });
    setPending(null);
    if (!r.ok) return setError(r.error);
    idem.reset();
    router.push(`/app/orders/${r.data.id}`);
  }

  if (quotes.length === 0) return null;
  return (
    <div className="space-y-6">
      <Labeled id="o-quote" label={t("orders.confirmedQuote")} hint={t("orders.ordersCanBeCreatedOnlyFrom")}>
        <select id="o-quote" className="input" value={quoteId} onChange={(e) => setQuoteId(e.target.value)}>
          {quotes.map((q) => (
            <option key={q.id} value={q.id}>
              {t("orders.validUntil", { supplierName: q.supplierName, value: `${fmt.day(q.expiresAt)} · ${q.currency}` })}
            </option>
          ))}
        </select>
      </Labeled>

      {quote ? (
        <>
          <ErrorBox error={error} />
          {filled && <p className="text-[13px] text-muted">{t("proposal.filled")}</p>}
          <div className="overflow-x-auto">
            <table className="data-table is-stacked">
              <thead>
                <tr>
                  <th>{t("common.products")}</th>
                  <th className="text-right">{t("common.unitPrice")}</th>
                  <th className="text-right">{t("common.minimum")}</th>
                  <th className="text-right">{t("common.orderQuantity")}</th>
                </tr>
              </thead>
              <tbody>
                {quote.lines.map((l) => (
                  <tr key={l.productId}>
                    <td>
                      {l.productName} <span className="text-subtle">· {l.sku}</span>
                    </td>
                    <td data-label={t("common.unitPrice")} className="text-right tabular-nums">
                      {fmt.money(l.unitPriceMinor, quote.currency)} / {fmt.unit(l.baseUnit)}
                    </td>
                    <td data-label={t("common.minimum")} className="text-right">{l.moqUnits}</td>
                    <td data-label={t("common.orderQuantity")} className="text-right">
                      <input
                        aria-label={t("common.quantityOf", { productName: l.productName })}
                        inputMode="numeric"
                        className="input w-28 text-right"
                        value={qtyOf(l)}
                        onChange={(e) => setQty((cur) => ({ ...cur, [l.productId]: e.target.value }))}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="flex items-baseline justify-between gap-4 text-[14px]" aria-live="polite">
            <span className="text-muted">{t("orders.goodsTotal")}</span>
            <span className="num text-[20px] font-[650]" data-testid="goods-total">{goodsMinor === null || !quote ? "—" : fmt.money(goodsMinor.toString(), quote.currency)}</span>
          </p>
          <Form onSubmit={(e) => { e.preventDefault(); void send("draft", e.currentTarget); }} noValidate className="grid gap-4 sm:grid-cols-2">
            <Labeled id="o-date" label={t("common.expectedDeliveryDate")}>
              <input id="o-date" name="expectedDeliveryDate" type="date" defaultValue={defaultDate} className="input" />
            </Labeled>
            <Labeled id="o-note" label={t("orders.noteToTheSupplier")}>
              <input id="o-note" name="note" maxLength={500} className="input" />
            </Labeled>
            <div className="flex flex-wrap gap-2 sm:col-span-2">
              <button type="submit" disabled={pending !== null} className="btn btn-primary">
                {pending === "draft" ? t("common.creating") : t("orders.createDraftOrder")}
              </button>
              <button
                type="button"
                disabled={pending !== null}
                className="btn btn-ghost"
                onClick={(e) => void send("forecast", e.currentTarget.form)}
              >
                {pending === "forecast" ? t("common.creating") : t("orders.createFromForecastSuggestions")}
              </button>
            </div>
          </Form>
        </>
      ) : null}
    </div>
  );
}
