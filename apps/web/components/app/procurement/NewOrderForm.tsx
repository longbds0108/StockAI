"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { formatVnd } from "@/lib/i18n/vi";
import { ErrorBox, Labeled } from "./shared";

type QuoteLine = { productId: string; productName: string; sku: string; baseUnit: string; unitPriceVnd: string; moqUnits: number; leadDays: number };
export type ConfirmedQuote = { id: string; supplierId: string; supplierName: string; expiresAt: string; lines: QuoteLine[] };

/**
 * Creates a draft order priced from one confirmed quote. Nothing is sent to the supplier here:
 * the owner submits, approves, and then sends the confirmation link.
 */
export function NewOrderForm({ storeId, quotes, defaultDate }: { storeId: string; quotes: ConfirmedQuote[]; defaultDate: string }) {
  const router = useRouter();
  const idem = useIdempotencyKey();
  const [quoteId, setQuoteId] = useState(quotes[0]?.id ?? "");
  const quote = quotes.find((q) => q.id === quoteId);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<"draft" | "forecast" | null>(null);
  const [error, setError] = useState<ApiError | null>(null);

  const qtyOf = (l: QuoteLine) => qty[l.productId] ?? String(l.moqUnits);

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
      <Labeled id="o-quote" label="Báo giá đã xác nhận" hint="Đơn chỉ được tạo từ báo giá còn hạn và đã xác nhận.">
        <select id="o-quote" className="input" value={quoteId} onChange={(e) => setQuoteId(e.target.value)}>
          {quotes.map((q) => (
            <option key={q.id} value={q.id}>
              {q.supplierName} · hết hạn {new Date(q.expiresAt).toLocaleDateString("vi-VN")}
            </option>
          ))}
        </select>
      </Labeled>

      {quote ? (
        <>
          <ErrorBox error={error} />
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Sản phẩm</th>
                  <th className="text-right">Đơn giá</th>
                  <th className="text-right">Tối thiểu</th>
                  <th className="text-right">Số lượng đặt</th>
                </tr>
              </thead>
              <tbody>
                {quote.lines.map((l) => (
                  <tr key={l.productId}>
                    <td>
                      {l.productName} <span className="text-subtle">· {l.sku}</span>
                    </td>
                    <td className="text-right tabular-nums">
                      {formatVnd(l.unitPriceVnd)} / {l.baseUnit}
                    </td>
                    <td className="text-right">{l.moqUnits}</td>
                    <td className="text-right">
                      <input
                        aria-label={`Số lượng ${l.productName}`}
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
          <form onSubmit={(e) => { e.preventDefault(); void send("draft", e.currentTarget); }} noValidate className="grid gap-4 sm:grid-cols-2">
            <Labeled id="o-date" label="Ngày nhận dự kiến">
              <input id="o-date" name="expectedDeliveryDate" type="date" defaultValue={defaultDate} className="input" />
            </Labeled>
            <Labeled id="o-note" label="Ghi chú cho nhà cung cấp">
              <input id="o-note" name="note" maxLength={500} className="input" />
            </Labeled>
            <div className="flex flex-wrap gap-2 sm:col-span-2">
              <button type="submit" disabled={pending !== null} className="btn btn-primary">
                {pending === "draft" ? "Đang tạo…" : "Tạo đơn nháp"}
              </button>
              <button
                type="button"
                disabled={pending !== null}
                className="btn btn-ghost"
                onClick={(e) => void send("forecast", e.currentTarget.form)}
              >
                {pending === "forecast" ? "Đang tạo…" : "Tạo từ đề xuất dự báo"}
              </button>
            </div>
          </form>
        </>
      ) : null}
    </div>
  );
}
