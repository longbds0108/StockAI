"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { useToast } from "@/components/ui/Toast";
import { ErrorBox, Labeled } from "./shared";

export type ReceiptLineView = { id: string; productName: string; baseUnit: string; qtyOrdered: number; qtyOpen: number };

/**
 * Goods receipt. Only good units go to stock; damaged, wrong and excess units are recorded but not stocked.
 * The delivery note number must be unique per order (DUPLICATE_RECEIPT), so a retry cannot add stock twice.
 * If a confirmed invoice already added the goods to stock, the server asks for an explicit acknowledgement
 * (INVOICE_ALREADY_IN_STOCK) instead of counting them a second time.
 */
export function ReceiptForm({ storeId, orderId, lines }: { storeId: string; orderId: string; lines: ReceiptLineView[] }) {
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [vals, setVals] = useState<Record<string, { good: string; damaged: string; wrong: string; excess: string }>>(() =>
    Object.fromEntries(lines.map((l) => [l.id, { good: String(l.qtyOpen), damaged: "0", wrong: "0", excess: "0" }])),
  );
  const [stockedByInvoice, setStockedByInvoice] = useState(false);
  const [ref, setRef] = useState("");
  const [when, setWhen] = useState("");
  const [note, setNote] = useState("");

  const setLine = (id: string, k: "good" | "damaged" | "wrong" | "excess", v: string) => setVals((cur) => ({ ...cur, [id]: { ...cur[id]!, [k]: v } }));

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const body = {
      deliveryRef: ref.trim(),
      deliveredAt: when ? `${when}T12:00:00+07:00` : null,
      note: note.trim() || null,
      goodsAlreadyStockedByInvoice: stockedByInvoice,
      lines: lines.map((l) => ({
        orderLineId: l.id,
        qtyGood: vals[l.id]!.good.trim() || "0",
        qtyDamaged: vals[l.id]!.damaged.trim() || "0",
        qtyWrong: vals[l.id]!.wrong.trim() || "0",
        qtyExcess: vals[l.id]!.excess.trim() || "0",
      })),
    };
    setBusy(true);
    setError(null);
    const r = await apiWrite("POST", `/api/v1/stores/${storeId}/orders/${orderId}/receipts`, body, { key: idem.keyFor(JSON.stringify(body)) });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    idem.reset();
    setStockedByInvoice(false);
    toast("Đã ghi nhận hàng nhập");
    router.push(`/app/orders/${orderId}`);
  }

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-5">
      <ErrorBox error={error} />
      {error?.code === "INVOICE_ALREADY_IN_STOCK" ? (
        <div className="rounded-lg border border-line-soft bg-canvas/60 p-4 text-[13px]">
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" checked={stockedByInvoice} onChange={(e) => setStockedByInvoice(e.target.checked)} />
            <span>
              Hàng này đã được cộng vào kho theo hóa đơn đã xác nhận. Ghi nhận phiếu này để đối chiếu, không cộng kho thêm lần nữa.
              Số lượng nhận tốt phải bằng số lượng trên hóa đơn.
            </span>
          </label>
        </div>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-3">
        <Labeled id="r-ref" label="Số phiếu giao hàng">
          <input id="r-ref" required minLength={2} maxLength={60} value={ref} onChange={(e) => setRef(e.target.value)} className="input" />
        </Labeled>
        <Labeled id="r-when" label="Ngày giao (không bắt buộc)">
          <input id="r-when" type="date" value={when} onChange={(e) => setWhen(e.target.value)} className="input" />
        </Labeled>
        <Labeled id="r-note" label="Ghi chú">
          <input id="r-note" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className="input" />
        </Labeled>
      </div>
      <div className="overflow-x-auto">
        <table className="data-table">
          <thead>
            <tr>
              <th>Sản phẩm</th>
              <th className="text-right">Còn chờ</th>
              <th className="text-right">Nhận tốt (nhập kho)</th>
              <th className="text-right">Hỏng</th>
              <th className="text-right">Sai hàng</th>
              <th className="text-right">Vượt đơn (không nhập kho)</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.id}>
                <td>
                  {l.productName} <span className="text-subtle">· {l.baseUnit}</span>
                </td>
                <td className="text-right tabular-nums">{l.qtyOpen}</td>
                {(["good", "damaged", "wrong", "excess"] as const).map((k) => (
                  <td key={k} className="text-right">
                    <input
                      aria-label={`${k === "good" ? "Nhận tốt" : k === "damaged" ? "Hỏng" : k === "wrong" ? "Sai hàng" : "Vượt đơn"} ${l.productName}`}
                      inputMode="numeric"
                      className="input w-24 text-right"
                      value={vals[l.id]![k]}
                      onChange={(e) => setLine(l.id, k, e.target.value)}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button type="submit" disabled={busy} className="btn btn-primary w-full sm:w-auto">
        {busy ? "Đang ghi nhận…" : "Ghi nhận hàng nhập"}
      </button>
    </form>
  );
}
