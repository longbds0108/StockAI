"use client";

import { useI18n } from "@/lib/i18n/client";
import { useState } from "react";
import { TriangleAlert } from "lucide-react";
import { zonedTime } from "@stockai/shared";
import { useRouter } from "@/lib/client/router";
import { apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { Form } from "@/components/ui/Form";
import { useTruck } from "@/components/app/truck/TruckTrip";
import { ErrorBox, Labeled } from "./shared";

export type ReceiptLineView = { id: string; productName: string; baseUnit: string; qtyOrdered: number; qtyOpen: number };

/**
 * Goods receipt. Only good units go to stock; damaged, wrong and excess units are recorded but not stocked.
 * The delivery note number must be unique per order (DUPLICATE_RECEIPT), so a retry cannot add stock twice.
 * If a confirmed invoice already added the goods to stock, the server asks for an explicit acknowledgement
 * (INVOICE_ALREADY_IN_STOCK) instead of counting them a second time.
 */
export function ReceiptForm({ storeId, orderId, lines, startRef }: { storeId: string; orderId: string; /** the store's own number for this delivery, used unless the supplier's note has one */ startRef: string; lines: ReceiptLineView[] }) {
  const { t, fmt, timezone } = useI18n();
  const router = useRouter();
  const truck = useTruck();
  const idem = useIdempotencyKey();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [vals, setVals] = useState<Record<string, { good: string; damaged: string; wrong: string; excess: string }>>(() =>
    Object.fromEntries(lines.map((l) => [l.id, { good: String(l.qtyOpen), damaged: "0", wrong: "0", excess: "0" }])),
  );
  const [stockedByInvoice, setStockedByInvoice] = useState(false);
  const [ref, setRef] = useState(startRef);
  const [problems, setProblems] = useState(false);
  const [when, setWhen] = useState("");
  const [note, setNote] = useState("");

  const setLine = (id: string, k: "good" | "damaged" | "wrong" | "excess", v: string) => setVals((cur) => ({ ...cur, [id]: { ...cur[id]!, [k]: v } }));

  async function send() {
    const body = {
      deliveryRef: ref.trim(),
      deliveredAt: when ? zonedTime(when, "12:00", timezone).toISOString() : null,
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
    truck.go({ title: t("truck.receiptMaking"), text: t("truck.items", { n: body.lines.filter((l) => l.qtyGood !== "0").length }), code: body.deliveryRef });
    const r = await apiWrite("POST", `/api/v1/stores/${storeId}/orders/${orderId}/receipts`, body, { key: idem.keyFor(JSON.stringify(body)) });
    setBusy(false);
    if (!r.ok) {
      truck.brake({ code: r.error.code, text: fmt.error(r.error.code), retry: () => void send() });
      return setError(r.error);
    }
    idem.reset();
    setStockedByInvoice(false);
    truck.arrive({ title: t("orders.goodsReceiptRecorded"), text: t("truck.items", { n: body.lines.filter((l) => l.qtyGood !== "0").length }), code: body.deliveryRef });
    router.pushFresh(`/app/orders/${orderId}`);
  }

  return (
    <Form onSubmit={(e) => { e.preventDefault(); void send(); }} noValidate className="space-y-5">
      <ErrorBox error={error} />
      {error?.code === "INVOICE_ALREADY_IN_STOCK" ? (
        <div className="rounded-lg border border-line-soft bg-canvas/60 p-4 text-[13px]">
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" checked={stockedByInvoice} onChange={(e) => setStockedByInvoice(e.target.checked)} />
            <span>
              {t("orders.theseGoodsWereAlreadyAddedTo")}
            </span>
          </label>
        </div>
      ) : null}
      <div className="overflow-x-auto">
        <table className="data-table is-stacked">
          <thead>
            <tr>
              <th>{t("common.products")}</th>
              <th className="text-right">{t("common.outstanding")}</th>
              <th className="text-right">{t("orders.goodIntoStock")}</th>
              {problems && <><th className="text-right">{t("orders.damaged")}</th><th className="text-right">{t("orders.wrongItem")}</th><th className="text-right">{t("orders.overTheOrderNotIntoStock")}</th></>}
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.id}>
                <td>
                  {l.productName} <span className="text-subtle">· {fmt.unit(l.baseUnit)}</span>
                </td>
                <td data-label={t("common.outstanding")} className="text-right tabular-nums">{l.qtyOpen}</td>
                {(problems ? (["good", "damaged", "wrong", "excess"] as const) : (["good"] as const)).map((k) => (
                  <td data-label={k === "good" ? t("orders.goodIntoStock") : k === "damaged" ? t("orders.damaged") : k === "wrong" ? t("orders.wrongItem") : t("orders.overTheOrderNotIntoStock")} key={k} className="text-right">
                    <input
                      aria-label={`${k === "good" ? t("orders.good") : k === "damaged" ? t("orders.damaged") : k === "wrong" ? t("orders.wrongItem") : t("orders.overTheOrder")} ${l.productName}`}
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
      {!problems && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setProblems(true)}><TriangleAlert size={15} />{t("receive.problems")}</button>}
      <div className="grid gap-4 sm:grid-cols-3">
        <Labeled id="r-ref" label={t("orders.deliveryNoteNumber")} hint={t("receive.refHint")}>
          <input id="r-ref" required minLength={2} maxLength={60} value={ref} onChange={(e) => setRef(e.target.value)} className="input" />
        </Labeled>
        <Labeled id="r-when" label={t("orders.deliveryDateOptional")}>
          <input id="r-when" type="date" value={when} onChange={(e) => setWhen(e.target.value)} className="input" />
        </Labeled>
        <Labeled id="r-note" label={t("orders.noteOptional")}>
          <input id="r-note" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className="input" />
        </Labeled>
      </div>
      <button type="submit" disabled={busy} className="btn btn-primary w-full sm:w-auto">
        {busy ? t("orders.recording") : t("common.receiveGoods")}
      </button>
    </Form>
  );
}
