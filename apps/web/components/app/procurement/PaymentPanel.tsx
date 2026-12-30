"use client";

import { useState } from "react";
import { useRouter } from "@/lib/client/router";
import { useI18n } from "@/lib/i18n/client";
import { apiUpload, apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { ERROR_FIELD_LABEL, PAYMENT_BLOCK_LABEL, PAYMENT_ENTRY_LABEL, PAYMENT_METHOD_LABEL } from "@/lib/i18n/procurement";
import { Form } from "@/components/ui/Form";
import { useToast } from "@/components/ui/Toast";
import { EVIDENCE_ACCEPT } from "./EvidencePanel";
import { ErrorBox, INVALID_AMOUNT, Labeled, PaymentStatusBadge } from "./shared";

export type PaymentSummary = {
  status: string;
  closeBlock: string | null;
  dueOn: string | null;
  overdue: boolean;
  payableMinor: string | null;
  paidMinor: string | null;
  outstandingMinor: string | null;
};
export type PaymentEntryView = {
  id: string;
  kind: string;
  amountMinor: string | null;
  payableMinor: string | null;
  paidOn: string | null;
  dueOn: string | null;
  method: string | null;
  reference: string | null;
  note: string | null;
  documentId: string | null;
  voided: boolean;
  recordedBy: string | null;
  at: string;
};
type Mode = "pay" | "terms" | "compare" | { void: string };

/**
 * What a person recorded about paying this order (spec 6.2). StockAI moves no money and asks no bank, and the card says
 * so. Entries are never edited: a wrong payment is taken back with a reason, and both lines stay.
 */
export function PaymentPanel({ storeId, orderId, version, currency, today, payment: p, entries, can, showBlock }: {
  storeId: string; orderId: string; version: number; currency: string; today: string;
  payment: PaymentSummary; entries: PaymentEntryView[];
  can: { pay: boolean; compare: boolean; takeBack: boolean };
  /** the goods side is done: say what still stands in the way of closing */
  showBlock: boolean;
}) {
  const { t, fmt } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [mode, setMode] = useState<Mode | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [file, setFile] = useState<{ id: string; fileName: string } | null>(null);
  const money = (minor: string | null) => fmt.money(minor, currency);
  const base = `/api/v1/stores/${storeId}`;
  const differs = p.paidMinor !== p.payableMinor;

  const open = (m: Mode | null) => {
    setMode(m);
    setError(null);
    setFile(null);
  };

  async function send(path: string, body: Record<string, unknown>, done: string) {
    setBusy(true);
    setError(null);
    const r = await apiWrite("POST", `${base}/orders/${orderId}/${path}`, body, { key: idem.keyFor(`${path}:${version}:${JSON.stringify(body)}`), ifMatch: version });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    idem.reset();
    open(null);
    toast(done);
    router.refresh();
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const chosen = e.target.files?.[0];
    if (!chosen) return;
    setBusy(true);
    setError(null);
    const r = await apiUpload<{ id: string; fileName: string }>(storeId, chosen, { purpose: "EVIDENCE", key: crypto.randomUUID() });
    setBusy(false);
    e.target.value = "";
    if (!r.ok) return setError(r.error);
    setFile(r.data);
  }

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const s = (name: string) => String(f.get(name) ?? "").trim();
    if (mode === "pay") {
      const amountMinor = fmt.parseMoney(s("amount"), currency);
      if (amountMinor === null) return setError(INVALID_AMOUNT);
      return void send("record-payment", { amountMinor, currency, paidOn: s("paidOn"), method: s("method"), reference: s("reference") || null, note: s("note") || null, documentId: file?.id ?? null }, t("orders.payRecorded"));
    }
    if (mode === "terms") return void send("credit-terms", { dueOn: s("dueOn"), note: s("note") }, t("orders.payTermsRecorded"));
    if (mode === "compare") return void send("reconcile-payment", { paidMinor: p.paidMinor, payableMinor: p.payableMinor, note: s("note") || null }, t("orders.payCompared"));
    if (mode) return void send("void-payment", { paymentId: mode.void, note: s("note") }, t("orders.payTakenBack"));
  }

  const invalidPath = Array.isArray(error?.details) ? (error.details[0]?.path ?? "") : "";
  const fileUrl = (id: string) => `${base}/evidence/${id}/file`;

  return (
    <section className="app-card mt-6 space-y-4 p-5" aria-labelledby="pay-title">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="pay-title" className="text-[15px] font-[620]">{t("orders.payTitle")}</h2>
        <PaymentStatusBadge status={p.status} />
        {p.overdue ? <span className="badge badge-danger">{t("orders.payOverdue")}</span> : null}
      </div>
      <p className="text-[12.5px] text-muted">{t("orders.payNotVerified")}</p>

      {p.payableMinor !== null ? (
        <dl className="grid grid-cols-2 gap-3 text-[13px] sm:grid-cols-4">
          <div><dt className="text-muted">{t("orders.payPayable")}</dt><dd className="num text-[16px] font-[650]">{money(p.payableMinor)}</dd></div>
          <div><dt className="text-muted">{t("orders.payPaid")}</dt><dd className="num text-[16px] font-[650]">{money(p.paidMinor)}</dd></div>
          <div><dt className="text-muted">{t("orders.payOutstanding")}</dt><dd className="num text-[16px] font-[650]">{money(p.outstandingMinor)}</dd></div>
          <div><dt className="text-muted">{t("orders.payDue")}</dt><dd className="text-[16px] font-[650]">{fmt.day(p.dueOn)}</dd></div>
        </dl>
      ) : null}
      {showBlock && p.closeBlock ? <p role="status" className="rounded-lg bg-canvas/60 px-3 py-2 text-[13px]">{t(PAYMENT_BLOCK_LABEL[p.closeBlock] ?? p.closeBlock)}</p> : null}

      {can.pay || can.compare ? (
        <div className="flex flex-wrap gap-2">
          {can.pay ? <button type="button" className="btn btn-primary btn-sm" aria-expanded={mode === "pay"} onClick={() => open("pay")}>{t("orders.payRecord")}</button> : null}
          {can.pay && p.outstandingMinor !== "0" ? <button type="button" className="btn btn-ghost btn-sm" aria-expanded={mode === "terms"} onClick={() => open("terms")}>{t("orders.payTerms")}</button> : null}
          {can.compare ? <button type="button" className="btn btn-ghost btn-sm" aria-expanded={mode === "compare"} onClick={() => open("compare")}>{t("orders.payCompare")}</button> : null}
        </div>
      ) : null}

      {mode ? (
        <Form key={typeof mode === "string" ? mode : mode.void} onSubmit={onSubmit} noValidate className="grid gap-4 border-t border-line-soft pt-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <ErrorBox error={error} />
            {invalidPath in ERROR_FIELD_LABEL && <p className="field-error">{t(ERROR_FIELD_LABEL[invalidPath]!)}</p>}
          </div>
          {mode === "pay" ? (
            <>
              <Labeled id="pay-amount" label={t("orders.payAmount", { currency })} hint={t("orders.payAmountHint", { amount: money(p.outstandingMinor) })}>
                <input id="pay-amount" name="amount" inputMode="decimal" autoComplete="off" className="input num" defaultValue={p.outstandingMinor === "0" ? "" : fmt.moneyInput(p.outstandingMinor, currency)} />
              </Labeled>
              <Labeled id="pay-date" label={t("orders.payDate")}>
                <input id="pay-date" name="paidOn" type="date" max={today} defaultValue={today} className="input" />
              </Labeled>
              <Labeled id="pay-method" label={t("orders.payMethod")}>
                <select id="pay-method" name="method" className="input" defaultValue="BANK_TRANSFER">
                  {Object.entries(PAYMENT_METHOD_LABEL).map(([k, label]) => <option key={k} value={k}>{t(label)}</option>)}
                </select>
              </Labeled>
              <Labeled id="pay-ref" label={t("orders.payReference")}>
                <input id="pay-ref" name="reference" maxLength={80} autoComplete="off" className="input" />
              </Labeled>
              <Labeled id="pay-file" label={t("orders.payEvidence")} hint={file ? t("orders.payFileChosen", { name: file.fileName }) : undefined}>
                <input id="pay-file" type="file" accept={EVIDENCE_ACCEPT} className="input" disabled={busy} onChange={onFile} />
              </Labeled>
            </>
          ) : null}
          {mode === "terms" ? (
            <Labeled id="pay-due" label={t("orders.payDueBy")}>
              <input id="pay-due" name="dueOn" type="date" min={today} className="input" />
            </Labeled>
          ) : null}
          {mode === "compare" ? <p className="text-[13px] sm:col-span-2">{differs ? t("orders.payCompareDiffers", { paid: money(p.paidMinor), payable: money(p.payableMinor) }) : t("orders.payCompareEqual", { paid: money(p.paidMinor) })}</p> : null}
          <Labeled id="pay-note" label={mode === "pay" || (mode === "compare" && !differs) ? t("common.note") : t("orders.payReason")}>
            <input id="pay-note" name="note" maxLength={300} className="input" />
          </Labeled>
          <div className="flex flex-wrap items-end gap-2 sm:col-span-2">
            <button type="submit" disabled={busy} className="btn btn-primary btn-sm">
              {busy ? t("common.saving") : mode === "pay" ? t("orders.paySave") : mode === "terms" ? t("orders.payTermsSave") : mode === "compare" ? t("orders.payCompareSave") : t("orders.payTakeBackSave")}
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => open(null)}>{t("common.cancel")}</button>
          </div>
        </Form>
      ) : null}

      {entries.length > 0 ? (
        <ul className="space-y-2 border-t border-line-soft pt-4 text-[13px]">
          {entries.map((e) => (
            <li key={e.id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg bg-canvas/60 px-3 py-2">
              <div className="min-w-0">
                <p className={e.voided ? "line-through" : "font-[580]"}>
                  {t(PAYMENT_ENTRY_LABEL[e.kind] ?? e.kind)}
                  {e.amountMinor !== null ? ` · ${money(e.amountMinor)}` : ""}
                  {e.dueOn ? ` · ${fmt.day(e.dueOn)}` : ""}
                  {e.paidOn ? ` · ${fmt.day(e.paidOn)}` : ""}
                  {e.method ? ` · ${t(PAYMENT_METHOD_LABEL[e.method] ?? e.method)}` : ""}
                </p>
                <p className="break-words text-muted">
                  {e.reference ? `${t("orders.payRef", { reference: e.reference })} · ` : ""}
                  {e.note ? `${e.note} · ` : ""}
                  {t("orders.payBy", { name: e.recordedBy ?? "—", at: fmt.dateTime(e.at) })}
                </p>
                {e.documentId ? <a href={fileUrl(e.documentId)} target="_blank" rel="noopener" className="underline">{t("orders.payViewEvidence")}</a> : null}
              </div>
              {e.voided ? <span className="badge badge-neutral">{t("orders.payTakenBackBadge")}</span> : e.kind === "PAYMENT" && can.takeBack ? (
                <button type="button" className="btn btn-quiet btn-sm" onClick={() => open({ void: e.id })}>{t("orders.payTakeBack")}</button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
