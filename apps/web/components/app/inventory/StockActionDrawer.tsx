"use client";

import { useI18n } from "@/lib/i18n/client";
import { useState } from "react";
import { useRouter } from "@/lib/client/router";
import { ArrowDownToLine, ArrowUpFromLine, ClipboardCheck, PackagePlus, RotateCcw, Trash2, Undo2 } from "lucide-react";
import { Form } from "@/components/ui/Form";
import { AmountInput } from "@/components/app/finance/AmountInput";
import { Drawer } from "@/components/ui/Drawer";
import { useToast } from "@/components/ui/Toast";
import { useTruck } from "@/components/app/truck/TruckTrip";
import { apiWrite, useIdempotencyKey } from "@/lib/client/api";
import { Glide } from "@/components/ui/Glide";

export type StockItem = { productId: string; name: string; sku: string; baseUnit: string; onHand: number | null; version: number };
type Mode = "move" | "count";

const TYPES = [
  { key: "RECEIPT", label: "common.goodsIn", icon: ArrowDownToLine, sign: 1, hint: "inventory.goodsActuallyReceivedAtTheStore" },
  { key: "SALE", label: "common.sales", icon: ArrowUpFromLine, sign: -1, hint: "inventory.totalSoldForExampleAtThe" },
  { key: "SHRINKAGE", label: "common.shrinkage", icon: Trash2, sign: -1, hint: "inventory.damagedExpiredOrLostAReason" },
  { key: "CUSTOMER_RETURN", label: "common.customerReturn", icon: Undo2, sign: 1, hint: "inventory.aCustomerReturnedGoodsThatCan" },
  { key: "SUPPLIER_RETURN", label: "inventory.returnToSupplier", icon: RotateCcw, sign: -1, hint: "inventory.goodsSentBackToTheSupplier" },
] as const;
const OPENING = { key: "OPENING", label: "common.openingStock", icon: PackagePlus, sign: 1, hint: "inventory.whatIsInTheStoreWhen" } as const;

export function StockActionDrawer({
  storeId,
  item,
  mode,
  canMove,
  canCount,
  trigger,
}: {
  storeId: string;
  item: StockItem;
  mode: Mode;
  canMove: boolean;
  canCount: boolean;
  trigger: { label: string; className?: string; icon?: React.ReactNode };
}) {
  const { t, fmt } = useI18n();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Mode>(mode);
  if (!canMove && !canCount) return null;
  const tabs = [canMove && "move", canCount && "count"].filter(Boolean) as Mode[];
  const active = tabs.includes(tab) ? tab : tabs[0]!;

  return (
    <>
      <button type="button" className={trigger.className ?? "btn btn-ghost btn-sm"} onClick={() => { setTab(mode); setOpen(true); }}>
        {trigger.icon}
        {trigger.label}
      </button>
      <Drawer open={open} onClose={() => setOpen(false)} title={item.name} description={t("inventory.currentStock", { sku: item.sku, value: item.onHand === null ? t("common.none") : `${fmt.qty(item.onHand)} ${fmt.unit(item.baseUnit)}` })} width="max-w-[480px]">
        {tabs.length > 1 && (
          <Glide className="segmented segmented-fill mb-5" aria-label={t("inventory.actionType")}>
            {tabs.map((x) => (
              <button key={x} type="button" aria-pressed={active === x} onClick={() => setTab(x)}>
                {x === "move" ? t("common.recordMovement") : t("common.stockCount")}
              </button>
            ))}
          </Glide>
        )}
        {active === "move" ? <MovementForm storeId={storeId} item={item} onDone={() => setOpen(false)} /> : <CountForm storeId={storeId} item={item} onDone={() => setOpen(false)} />}
      </Drawer>
    </>
  );
}

/** movements that can carry an amount: what the goods cost, or what was refunded */
const AMOUNT_LABEL: Record<string, string> = { RECEIPT: "finance.whatTheseGoodsCost", OPENING: "finance.whatTheseGoodsCost", CUSTOMER_RETURN: "finance.totalRefunded" };

function MovementForm({ storeId, item, onDone }: { storeId: string; item: StockItem; onDone: () => void }) {
  const { t, fmt, currency } = useI18n();
  const [amountText, setAmountText] = useState("");
  const router = useRouter();
  const truck = useTruck();
  const idem = useIdempotencyKey();
  const choices = item.onHand === null ? [OPENING, ...TYPES] : TYPES;
  const [type, setType] = useState<string>(choices[0]!.key);
  const [qty, setQty] = useState("");
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chosen = choices.find((c) => c.key === type) ?? choices[0]!;
  const n = Number(qty);
  const valid = Number.isInteger(n) && n > 0;
  const after = valid ? (item.onHand ?? 0) + chosen.sign * n : null;

  async function send() {
    if (!valid) return setError(t("inventory.enterAWholeNumberGreaterThan"));
    if (after !== null && after < 0) return setError(fmt.error("INSUFFICIENT_STOCK"));
    if (type === "SHRINKAGE" && !reason.trim()) return setError(t("inventory.shrinkageNeedsAReason"));
    const minor = AMOUNT_LABEL[type] && amountText.trim() ? fmt.parseMoney(amountText, currency) : undefined;
    if (minor === null) return setError(t("region.amountUnclear"));
    setPending(true);
    setError(null);
    truck.go({ title: t(chosen.sign > 0 ? "truck.inMaking" : "truck.outMaking"), text: item.name, code: item.sku });
    const body = { productId: item.productId, type, qty: n, ...(minor === undefined ? {} : { amount: { minor, currency } }), ...(reason.trim() ? { reason: reason.trim() } : {}) };
    const r = await apiWrite("POST", `/api/v1/stores/${storeId}/inventory/movements`, body, { key: idem.keyFor(JSON.stringify(body)) });
    setPending(false);
    if (!r.ok) {
      const why = r.error.code === "VALIDATION_FAILED" ? t("inventory.pleaseCheckTheQuantityAndThe") : fmt.error(r.error.code);
      truck.brake({ code: r.error.code, text: why, retry: () => void send() });
      return setError(why);
    }
    idem.reset();
    truck.arrive({ title: t(chosen.sign > 0 ? "truck.inDone" : "truck.outDone"), text: t("inventory.recorded", { value: t(chosen.label).toLowerCase(), n: fmt.qty(n), baseUnit: fmt.unit(item.baseUnit) }), code: item.sku });
    router.refresh();
    onDone();
  }

  return (
    <Form onSubmit={(e) => { e.preventDefault(); void send(); }} className="space-y-5" noValidate>
      <fieldset>
        <legend className="label">{t("inventory.movementType")}</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {choices.map((c) => (
            <label key={c.key} className={`flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-[13px] transition-colors ${type === c.key ? "border-primary bg-primary-light text-primary-deep" : "border-line hover:border-subtle"}`}>
              <input type="radio" name="type" value={c.key} checked={type === c.key} onChange={() => setType(c.key)} className="sr-only" />
              <c.icon size={16} aria-hidden />
              <span className="font-[560]">{t(c.label)}</span>
            </label>
          ))}
        </div>
        <p className="hint mt-2">{t(chosen.hint)}</p>
      </fieldset>
      <div>
        <label htmlFor="mv-qty" className="label">{t("inventory.quantity", { baseUnit: fmt.unit(item.baseUnit) })}</label>
        <input id="mv-qty" inputMode="numeric" autoComplete="off" className="input num" value={qty} onChange={(e) => setQty(e.target.value.replace(/[^\d]/g, ""))} placeholder="0" data-autofocus />
        {after !== null && (
          <p className={`hint mt-1.5 ${after < 0 ? "!text-danger" : ""}`}>
            {t("inventory.stockAfterwards")}{" "}<span className="num font-[600] text-ink">{fmt.qty(after)}</span> {fmt.unit(item.baseUnit)}
          </p>
        )}
      </div>
      {AMOUNT_LABEL[type] && (
        <AmountInput id="mv-amount" label={`${t(AMOUNT_LABEL[type])} ${t("inventory.optional")}`} hint={t(type === "CUSTOMER_RETURN" ? "finance.refundHint" : "finance.goodsCostHint")} value={amountText} onValue={setAmountText} />
      )}
      <div>
        <label htmlFor="mv-reason" className="label">{t("common.reason")}{" "}{type === "SHRINKAGE" ? "" : <span className="text-subtle">{t("inventory.optional")}</span>}</label>
        <input id="mv-reason" className="input" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={type === "SHRINKAGE" ? t("inventory.example2DentedCansExpired") : ""} />
      </div>
      {error && <p className="alert-error" role="alert">{error}</p>}
      <button type="submit" className="btn btn-primary w-full" disabled={pending}>
        {pending ? t("common.recording") : t("inventory.recordType", { value: t(chosen.label).toLowerCase() })}
      </button>
    </Form>
  );
}

function CountForm({ storeId, item, onDone }: { storeId: string; item: StockItem; onDone: () => void }) {
  const { t, fmt } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [counted, setCounted] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const n = Number(counted);
  const valid = counted !== "" && Number.isInteger(n) && n >= 0;
  const diff = valid ? n - (item.onHand ?? 0) : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!valid) return setError(t("inventory.enterTheCountedQuantity0Or"));
    setPending(true);
    setError(null);
    const body = { productId: item.productId, countedQty: n, expectedVersion: item.version };
    const r = await apiWrite<{ status: string }>("POST", `/api/v1/stores/${storeId}/inventory/counts`, body, { key: idem.keyFor(JSON.stringify(body)) });
    setPending(false);
    if (!r.ok) {
      if (r.error.code === "VERSION_CONFLICT") {
        router.refresh();
        return setError(t("inventory.someoneElseJustUpdatedThisStock"));
      }
      return setError(fmt.error(r.error.code));
    }
    idem.reset();
    toast(r.data.status === "NO_CHANGE" ? t("inventory.countedMatchesTheStockFigure") : t("inventory.counted3", { n: fmt.qty(n), baseUnit: fmt.unit(item.baseUnit) }));
    router.refresh();
    onDone();
  }

  return (
    <Form onSubmit={submit} className="space-y-5" noValidate>
      <div className="rounded-lg bg-canvas p-4 ring-1 ring-line-soft">
        <p className="text-[12.5px] text-muted">{t("inventory.stockInTheSystem")}</p>
        <p className="num mt-0.5 text-[22px] font-[640] text-ink">{item.onHand === null ? t("common.none2") : `${fmt.qty(item.onHand)} ${fmt.unit(item.baseUnit)}`}</p>
        <p className="hint mt-1">{t("inventory.countTheActualGoodsAndEnter")}</p>
      </div>
      <div>
        <label htmlFor="ct-qty" className="label">{t("inventory.countedQuantity", { baseUnit: fmt.unit(item.baseUnit) })}</label>
        <input id="ct-qty" inputMode="numeric" autoComplete="off" className="input num" value={counted} onChange={(e) => setCounted(e.target.value.replace(/[^\d]/g, ""))} placeholder="0" data-autofocus />
        {diff !== null && (
          <p className="hint mt-1.5">
            {diff === 0 ? t("inventory.matchesTheSystem") : <>{t("inventory.difference")}{" "}<span className={`num font-[600] ${diff < 0 ? "text-danger" : "text-success"}`}>{diff > 0 ? "+" : ""}{fmt.qty(diff)}</span> {fmt.unit(item.baseUnit)}</>}
          </p>
        )}
      </div>
      {error && <p className="alert-error" role="alert">{error}</p>}
      <button type="submit" className="btn btn-primary w-full" disabled={pending}>
        <ClipboardCheck size={16} /> {pending ? t("common.saving") : t("inventory.saveCount")}
      </button>
    </Form>
  );
}
