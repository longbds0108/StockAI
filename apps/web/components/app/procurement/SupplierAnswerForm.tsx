"use client";

import { useI18n } from "@/lib/i18n/client";
import { useState } from "react";
import { apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { ErrorBox, INVALID_AMOUNT } from "./shared";
import { SupplierNext } from "./SupplierNext";
import type { View } from "./SupplierOrderView";

type Decision = "CONFIRMED" | "REJECTED" | "CHANGE_REQUESTED";

/** The supplier's own answer on the public page. One answer per link: the server returns the first answer on repeat. */
export function SupplierAnswerForm({ token, order, next, onConfirmed }: { token: string; order: View["order"]; next: Pick<View, "holdsFirst" | "needsWallet">; onConfirmed: () => void }) {
  const { t, fmt } = useI18n();
  const idem = useIdempotencyKey();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<Decision | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [done, setDone] = useState<{ decision: string; replayed: boolean } | null>(null);

  // what the supplier would rather have; empty fields mean "as ordered"
  const [changing, setChanging] = useState(false);
  const [date, setDate] = useState("");
  const [lines, setLines] = useState(order.lines.map(() => ({ qty: "", price: "" })));
  const edit = (i: number, patch: Partial<{ qty: string; price: string }>) => setLines((x) => x.map((l, k) => (k === i ? { ...l, ...patch } : l)));

  async function answer(decision: Decision) {
    const wanted = lines.map((l) => ({ qty: l.qty.trim(), unitPriceMinor: l.price.trim() ? fmt.parseMoney(l.price, order.currency) : "" }));
    if (decision === "CHANGE_REQUESTED" && wanted.some((l) => l.unitPriceMinor === null)) return setError(INVALID_AMOUNT);
    const body = { decision, note: note.trim() || null, ...(decision === "CHANGE_REQUESTED" ? { proposal: { deliveryDate: date || null, lines: wanted } } : {}) };
    setBusy(decision);
    setError(null);
    const r = await apiWrite<{ decision: string; replayed: boolean }>("POST", "/api/v1/supplier-links", body, { key: idem.keyFor(`${decision}:${JSON.stringify(body)}`), bearer: token });
    setBusy(null);
    if (!r.ok) return setError(r.error);
    setDone(r.data);
    if (r.data.decision === "CONFIRMED") onConfirmed();
  }

  if (done) {
    return (
      <div role="status" className="space-y-1.5 rounded-xl bg-primary-light p-4 text-[14px] leading-relaxed">
        <p>{done.decision === "CHANGE_REQUESTED" ? t("sup.changeSent") : done.decision === "CONFIRMED" ? t("orders.thankYouYouConfirmedThisOrder") : t("orders.youDeclinedThisOrder")}
        {done.replayed ? t("orders.yourEarlierAnswerStillStands") : null}</p>
        {done.decision === "CONFIRMED" && <SupplierNext {...next} />}
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <ErrorBox error={error} />
      {changing ? (
        <div className="space-y-4">
          <p className="text-[13.5px] text-muted">{t("sup.changeIntro")}</p>
          <div>
            <label htmlFor="sup-date" className="label">{t("sup.newDate")}</label>
            <input id="sup-date" type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          {order.lines.map((l, i) => (
            <fieldset key={i} className="grid grid-cols-2 gap-3">
              <legend className="col-span-2 mb-1 text-[13px] font-[580]">{l.productName}</legend>
              <div>
                <label htmlFor={`sup-qty-${i}`} className="label">{t("common.quantity")}</label>
                <input id={`sup-qty-${i}`} inputMode="numeric" className="input num" placeholder={String(l.qtyOrdered)} value={lines[i]!.qty} onChange={(e) => edit(i, { qty: e.target.value })} />
              </div>
              <div>
                <label htmlFor={`sup-price-${i}`} className="label">{t("common.unitPrice")} ({order.currency})</label>
                <input id={`sup-price-${i}`} inputMode="decimal" className="input num" placeholder={fmt.moneyInput(l.unitPriceMinor, order.currency)} value={lines[i]!.price} onChange={(e) => edit(i, { price: e.target.value })} />
              </div>
            </fieldset>
          ))}
        </div>
      ) : null}
      <div>
        <label htmlFor="sup-note" className="label">
          {t("orders.noteOptional")}
        </label>
        <textarea id="sup-note" rows={3} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} className="input" />
      </div>
      {changing ? (
        <div className="flex flex-col gap-2 sm:flex-row">
          <button type="button" className="btn btn-primary" disabled={busy !== null} onClick={() => answer("CHANGE_REQUESTED")}>{t(busy ? "common.sending" : "sup.changeSend")}</button>
          <button type="button" className="btn btn-quiet" disabled={busy !== null} onClick={() => setChanging(false)}>{t("sup.back")}</button>
        </div>
      ) : null}
      <div className={changing ? "hidden" : "flex flex-col gap-2 sm:flex-row"}>
        <button type="button" className="btn btn-primary" disabled={busy !== null} onClick={() => answer("CONFIRMED")}>
          {busy === "CONFIRMED" ? t("common.sending") : t("common.confirmOrder")}
        </button>
        <button type="button" className="btn btn-ghost" disabled={busy !== null} onClick={() => answer("REJECTED")}>
          {busy === "REJECTED" ? t("common.sending") : t("orders.declineThisOrder")}
        </button>
        <button type="button" className="btn btn-ghost" disabled={busy !== null} onClick={() => setChanging(true)}>{t("sup.change")}</button>
      </div>
      <p className="hint">{t("orders.youCanAnswerOnlyOnceThe")}</p>
    </div>
  );
}
