"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Coins, RefreshCw, Tag, Undo2 } from "lucide-react";
import { Drawer } from "@/components/ui/Drawer";
import { Form } from "@/components/ui/Form";
import { useToast } from "@/components/ui/Toast";
import { apiWrite, useIdempotencyKey } from "@/lib/client/api";
import { useI18n } from "@/lib/i18n/client";
import { AmountInput } from "./AmountInput";

/** Shared state of the small "enter an amount" drawers. */
function useAmountForm(storeId: string, path: string) {
  const { fmt, currency: storeCurrency } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [currency, setCurrency] = useState<string>(storeCurrency);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return {
    open, setOpen, text, setText, currency, setCurrency, pending, error, setError,
    minor: fmt.parseMoney(text, currency),
    async send<T>(body: unknown, done: (data: T) => string) {
      setPending(true);
      setError(null);
      const r = await apiWrite<T>("POST", `/api/v1/stores/${storeId}/finance/${path}`, body, { key: idem.keyFor(JSON.stringify(body)) });
      setPending(false);
      if (!r.ok) {
        if (r.error.code === "VERSION_CONFLICT") router.refresh();
        return setError(fmt.error(r.error.code));
      }
      idem.reset();
      toast(done(r.data));
      setOpen(false);
      setText("");
      router.refresh();
    },
  };
}

/** The cost of the goods on hand, typed by a person from an invoice or receipt. */
export function SetCostButton({ storeId, product, known }: { storeId: string; product: { productId: string; name: string; baseUnit: string; onHand: number }; known?: boolean }) {
  const { t, fmt } = useI18n();
  const f = useAmountForm(storeId, `costs/${product.productId}`);
  const [per, setPer] = useState("1");
  const [reason, setReason] = useState("");
  const unit = fmt.unit(product.baseUnit);
  function submit(e: React.FormEvent) {
    e.preventDefault();
    const perUnits = Number(per);
    if (f.minor === null) return f.setError(t("region.amountUnclear"));
    if (!Number.isInteger(perUnits) || perUnits < 1) return f.setError(t("finance.enterHowManyUnits"));
    if (reason.trim().length < 3) return f.setError(t("inventory.enterAReasonAtLeast3"));
    void f.send({ costMinor: f.minor, perUnits, currency: f.currency, reason: reason.trim() }, () => t("finance.costSaved"));
  }
  return (
    <>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => f.setOpen(true)}>
        <Coins size={15} /> {known ? t("finance.changeCost") : t("finance.enterCost")}
      </button>
      <Drawer open={f.open} onClose={() => f.setOpen(false)} title={t("finance.costOfStockOnHand")} description={`${product.name} · ${fmt.qty(product.onHand)} ${unit}`} width="max-w-[440px]">
        <Form onSubmit={submit} className="space-y-5 pb-5" noValidate>
          <AmountInput id="cost-amount" label={t("finance.purchasePrice")} value={f.text} currency={f.currency} onValue={f.setText} onCurrency={f.setCurrency} autoFocus />
          <div>
            <label htmlFor="cost-per" className="label">{t("finance.forHowManyUnits", { unit })}</label>
            <input id="cost-per" inputMode="numeric" className="input num" value={per} onChange={(e) => setPer(e.target.value.replace(/[^\d]/g, ""))} />
            <p className="hint">{t("finance.perUnitsHint")}</p>
          </div>
          <div>
            <label htmlFor="cost-reason" className="label">{t("finance.whereFrom")}</label>
            <input id="cost-reason" className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("finance.whereFromExample")} />
          </div>
          <p className="alert-info">{t("finance.costNote")}</p>
          {f.error && <p className="alert-error" role="alert">{f.error}</p>}
          <button type="submit" className="btn btn-primary w-full" disabled={f.pending}>{f.pending ? t("common.saving") : t("finance.saveCost")}</button>
        </Form>
      </Drawer>
    </>
  );
}

/** One price for every sale of a product that has none, between two days. */
export function FillPriceButton({ storeId, product, from, to }: { storeId: string; product: { productId: string; name: string; baseUnit: string }; from: string; to: string }) {
  const { t, fmt } = useI18n();
  const f = useAmountForm(storeId, "missing-prices");
  const [range, setRange] = useState({ from, to });
  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (f.minor === null) return f.setError(t("region.amountUnclear"));
    if (!range.from || !range.to || range.from > range.to) return f.setError(t("finance.periodInvalid"));
    void f.send<{ filled: number }>({ productId: product.productId, ...range, unitPriceMinor: f.minor, currency: f.currency }, (r) => t("finance.pricesSaved", { n: r.filled }));
  }
  return (
    <>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => f.setOpen(true)}><Tag size={15} /> {t("finance.enterPrice")}</button>
      <Drawer open={f.open} onClose={() => f.setOpen(false)} title={t("finance.sellingPriceAtThatTime")} description={product.name} width="max-w-[440px]">
        <Form onSubmit={submit} className="space-y-5 pb-5" noValidate>
          <AmountInput id="fill-price" label={t("finance.priceOfOne", { unit: fmt.unit(product.baseUnit) })} value={f.text} currency={f.currency} onValue={f.setText} onCurrency={f.setCurrency} autoFocus />
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="fill-from" className="label">{t("finance.from")}</label>
              <input id="fill-from" type="date" className="input" value={range.from} max={to} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} />
            </div>
            <div>
              <label htmlFor="fill-to" className="label">{t("finance.to")}</label>
              <input id="fill-to" type="date" className="input" value={range.to} max={to} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} />
            </div>
          </div>
          <p className="alert-info">{t("finance.fillNote")}</p>
          {f.error && <p className="alert-error" role="alert">{f.error}</p>}
          <button type="submit" className="btn btn-primary w-full" disabled={f.pending}>{f.pending ? t("common.saving") : t("finance.savePrice")}</button>
        </Form>
      </Drawer>
    </>
  );
}

/** What was given back for one customer return. */
export function RefundButton({ storeId, movementId, label }: { storeId: string; movementId: string; label: string }) {
  const { t } = useI18n();
  const f = useAmountForm(storeId, "amounts");
  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (f.minor === null) return f.setError(t("region.amountUnclear"));
    void f.send({ movementId, currency: f.currency, amountMinor: f.minor, expectedRevision: 0 }, () => t("finance.refundSaved"));
  }
  return (
    <>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => f.setOpen(true)}><Undo2 size={15} /> {t("finance.enterRefund")}</button>
      <Drawer open={f.open} onClose={() => f.setOpen(false)} title={t("finance.refundedAmount")} description={label} width="max-w-[440px]">
        <Form onSubmit={submit} className="space-y-5 pb-5" noValidate>
          <AmountInput id="refund-amount" label={t("finance.totalRefunded")} value={f.text} currency={f.currency} onValue={f.setText} onCurrency={f.setCurrency} autoFocus />
          {f.error && <p className="alert-error" role="alert">{f.error}</p>}
          <button type="submit" className="btn btn-primary w-full" disabled={f.pending}>{f.pending ? t("common.saving") : t("finance.saveRefund")}</button>
        </Form>
      </Drawer>
    </>
  );
}

/** Works out costs for stock recorded before this feature, from orders and invoices already in the system. */
export function SyncCostsButton({ storeId }: { storeId: string }) {
  const { t, fmt } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [pending, setPending] = useState(false);
  async function run() {
    setPending(true);
    let done = 0;
    for (;;) {
      const r = await apiWrite<{ products: number; left: number }>("POST", `/api/v1/stores/${storeId}/finance/costs/sync`, {}, { key: crypto.randomUUID() });
      if (!r.ok) {
        toast(fmt.error(r.error.code));
        break;
      }
      done += r.data.products;
      if (r.data.left === 0 || r.data.products === 0) {
        toast(t("finance.costsWorkedOut", { n: done }));
        break;
      }
    }
    setPending(false);
    router.refresh();
  }
  return <button type="button" className="btn btn-ghost btn-sm" onClick={run} disabled={pending}><RefreshCw size={15} className={pending ? "animate-spin" : ""} /> {pending ? t("finance.workingOut") : t("finance.workOutCosts")}</button>;
}
