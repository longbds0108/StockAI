"use client";

import { useI18n } from "@/lib/i18n/client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, PackageCheck, Plus, Save, Trash2 } from "lucide-react";
import { suggestUnitsPerUnit, type ProductCandidate } from "@stockai/domain";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/Toast";
import { currencyInfo, fromMinor, LEGACY_CURRENCY, toMinor } from "@stockai/shared";
import { CurrencyOptions } from "@/components/app/RegionFields";
import { apiWrite, useIdempotencyKey } from "@/lib/client/api";
import { confidenceTier } from "@/lib/i18n/labels";
import type { DocumentDto } from "@/lib/server/services/documents";

export type ReviewProduct = { id: string; name: string; sku: string; barcode: string | null; baseUnit: string; packSize: number };

type Line = {
  key: string;
  sourceIndex: number | null;
  rawName: string;
  productId: string;
  qty: string;
  unit: string;
  unitsPerUnit: string;
  /** as typed, in the invoice's currency */
  unitCost: string;
  lineTotal: string;
  include: boolean;
  confidence: number | null;
  warnings: string[];
  candidates: ProductCandidate[];
  evidence: string;
};

const WARNING_TEXT: Record<string, string> = {
  ARITHMETIC_MISMATCH: "documents.quantityUnitPriceDoesNotMatch",
  PRICE_INFERRED: "documents.unitPriceWorkedOutFromThe",
  LOW_OCR_CONFIDENCE: "documents.theTextWasHardToRead",
  DECIMAL_QTY: "documents.quantityHasDecimals",
  NO_LINES: "documents.noItemLinesFoundAddLines",
  NO_TOTAL: "documents.noTotalAmountFound",
  TOTAL_MISMATCH: "documents.theLinesDoNotAddUp",
  NO_SUPPLIER: "documents.noSupplierNameFound",
  CURRENCY_ASSUMED: "documents.currencyAssumed",
  NO_DATE: "documents.noInvoiceDateFound",
};

const digits = (s: string) => s.replace(/[^\d]/g, "");
const toNum = (s: string) => (s.trim() === "" ? NaN : Number(s.replace(",", ".")));

export type OpenOrderOption = { id: string; number: string; supplierName: string };

export function DocumentReview({
  storeId,
  doc,
  products,
  canConfirm,
  openOrders = [],
}: {
  storeId: string;
  doc: DocumentDto;
  products: ReviewProduct[];
  canConfirm: boolean;
  openOrders?: OpenOrderOption[];
}) {
  const { t, fmt } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const saveKey = useIdempotencyKey();
  const confirmKey = useIdempotencyKey();
  const draft = doc.draft!;
  const d = draft.data;
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  const [supplierName, setSupplier] = useState(d.supplierName ?? "");
  const [invoiceNumber, setNumber] = useState(d.invoiceNumber ?? "");
  const [documentDate, setDate] = useState(d.documentDate ?? "");
  const [currency, setCurrency] = useState<string>(d.currency ?? LEGACY_CURRENCY);
  // Amounts are kept as typed. In a currency without decimals only the digits count ("180.000" is 180000);
  // otherwise the text is read in the reader's number format and an unclear one blocks the confirmation.
  const whole = currencyInfo(currency).minorDigits === 0;
  const typed = (v: string) => (whole ? digits(v) : v.replace(/[^\d.,\s]/g, ""));
  const minorOf = (text: string): string => (whole ? digits(text) : text.trim() === "" ? "" : (fmt.parseMoney(text, currency) ?? ""));
  const unclear = (text: string) => text.trim() !== "" && minorOf(text) === "";
  const initial = (minor: string | null | undefined) => (!minor ? "" : whole ? minor : fmt.moneyInput(minor, currency));
  const [totalText, setTotal] = useState(() => initial(d.totalMinor));
  const [shippingText, setShipping] = useState(() => initial(d.shippingFeeMinor));
  const totalMinor = minorOf(totalText);
  const shippingFeeMinor = minorOf(shippingText);
  const [lines, setLines] = useState<Line[]>(() =>
    d.lines.map((l, i) => ({
      key: `s${i}`,
      sourceIndex: i,
      rawName: l.rawName,
      productId: l.productId ?? "",
      qty: String(l.qty),
      unit: l.unit ?? "",
      unitsPerUnit: String(l.unitsPerUnit),
      unitCost: initial(l.unitCostMinor),
      lineTotal: initial(l.lineTotalMinor),
      include: l.include,
      confidence: l.confidence,
      warnings: l.warnings,
      candidates: l.candidates ?? [],
      evidence: l.evidence,
    })),
  );
  const [pending, setPending] = useState<"save" | "confirm" | null>(null);
  /** the invoice documents this purchase order; its goods then come from the receipt, not from this invoice */
  const [linkOrderId, setLinkOrderId] = useState("");
  /** entered when the invoice matches an open order and is not linked to it */
  const [unlinkedReason, setUnlinkedReason] = useState("");
  const [needsReason, setNeedsReason] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);

  const update = (key: string, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const chooseProduct = (l: Line, productId: string) => {
    const p = byId.get(productId);
    const units = p ? suggestUnitsPerUnit(l.unit || null, p).units : 1;
    update(l.key, { productId, unitsPerUnit: String(units) });
  };

  const included = lines.filter((l) => l.include);
  const lineProblems = (l: Line): string[] => {
    const out: string[] = [];
    const q = toNum(l.qty);
    const u = Number(l.unitsPerUnit);
    if (unclear(l.unitCost) || unclear(l.lineTotal)) out.push(t("region.amountUnclear"));
    if (!l.productId) out.push(t("documents.chooseAProduct"));
    if (!(q > 0)) out.push(t("documents.quantityMustBeGreaterThan0"));
    else if (!Number.isInteger(q * u)) out.push(t("documents.theConvertedQuantityMustBeA"));
    if (!(Number.isInteger(u) && u >= 1)) out.push(t("documents.conversionMustBeAWholeNumber"));
    return out;
  };
  const blocking = [
    ...(unclear(totalText) || unclear(shippingText) ? [t("region.amountUnclear")] : []),
    ...included.flatMap((l) => lineProblems(l).map((m) => `${l.rawName}: ${m}`)),
  ];

  /** The same printed figures read in another currency: 12.50 EUR becomes 12.50 USD, not a converted amount. */
  function changeCurrency(next: string) {
    const move = (text: string) => {
      const minor = minorOf(text);
      if (minor === "") return "";
      try {
        const moved = toMinor(fromMinor(BigInt(minor), currency, true), next).toString();
        return currencyInfo(next).minorDigits === 0 ? moved : fmt.moneyInput(moved, next);
      } catch {
        return ""; // has decimals the new currency does not have: the person types it again
      }
    };
    setCurrency(next);
    setTotal(move(totalText));
    setShipping(move(shippingText));
    setLines((ls) => ls.map((l) => ({ ...l, unitCost: move(l.unitCost), lineTotal: move(l.lineTotal) })));
  }
  const sum = included.reduce((s, l) => s + (Number(minorOf(l.lineTotal)) || 0), 0) + (Number(shippingFeeMinor) || 0);
  const totalMismatch = totalMinor !== "" && included.length > 0 && Math.abs(sum - Number(totalMinor)) > Math.max(1, Number(totalMinor) * 0.01);
  const receipt = included
    .filter((l) => l.productId && toNum(l.qty) > 0)
    .map((l) => ({ product: byId.get(l.productId), units: toNum(l.qty) * Number(l.unitsPerUnit) }));

  function payload() {
    return {
      supplierName: supplierName.trim() || null,
      invoiceNumber: invoiceNumber.trim() || null,
      documentDate: documentDate || null,
      currency,
      totalMinor: totalMinor || null,
      shippingFeeMinor: shippingFeeMinor || null,
      lines: lines.map((l) => ({
        sourceIndex: l.sourceIndex,
        rawName: l.rawName.trim() || t("documents.lineEnteredByHand"),
        productId: l.productId || null,
        qty: toNum(l.qty) > 0 ? toNum(l.qty) : 1,
        unit: l.unit.trim() || null,
        unitsPerUnit: Number(l.unitsPerUnit) >= 1 ? Math.floor(Number(l.unitsPerUnit)) : 1,
        unitCostMinor: minorOf(l.unitCost) || null,
        lineTotalMinor: minorOf(l.lineTotal) || null,
        include: l.include,
      })),
    };
  }

  async function save() {
    setPending("save");
    setError(null);
    const body = payload();
    const r = await apiWrite<DocumentDto>("PATCH", `/api/v1/stores/${storeId}/documents/${doc.id}/draft`, body, { key: saveKey.keyFor(JSON.stringify(body)), ifMatch: draft.version });
    setPending(null);
    if (!r.ok) return setError(r.error.code === "VERSION_CONFLICT" ? t("documents.someoneElseJustEditedThisDraft") : fmt.error(r.error.code));
    saveKey.reset();
    toast(t("documents.draftSaved"));
    router.refresh();
  }

  async function confirm() {
    setPending("confirm");
    setError(null);
    const body = { ...payload(), purchaseOrderId: linkOrderId || null, unlinkedReason: unlinkedReason.trim() || null };
    const r = await apiWrite<{ movements: number; receivedUnits: number }>("POST", `/api/v1/stores/${storeId}/documents/${doc.id}/confirm`, body, {
      key: confirmKey.keyFor(JSON.stringify(body)),
      ifMatch: draft.version,
    });
    setPending(null);
    setAsking(false);
    if (!r.ok) {
      if (r.error.code === "VERSION_CONFLICT") return setError(t("documents.thisDraftWasJustChangedOr"));
      if (r.error.code === "VALIDATION_FAILED") return setError(t("documents.someLinesAreNotValidYet"));
      if (r.error.code === "INVOICE_MATCHES_ORDER") {
        setNeedsReason(true);
        const numbers = (r.error.details as unknown as { orderNumbers?: string[] } | undefined)?.orderNumbers ?? [];
        return setError(
          t("documents.thisInvoiceMatchesTheOpenOrder", { value: numbers.join(", ") }),
        );
      }
      if (r.error.code === "INVOICE_SUPPLIER_MISMATCH") return setError(t("common.theSupplierOnTheInvoiceDoes"));
      return setError(fmt.error(r.error.code));
    }
    if (linkOrderId) {
      toast(t("documents.theInvoiceIsLinkedToThe"));
    } else {
      toast(t("documents.addedUnitsToStockFromLines", { receivedUnits: fmt.qty(r.data.receivedUnits), movements: r.data.movements }));
    }
    router.refresh();
  }

  const symbol = fmt.symbol(currency);
  const amountMode = whole ? "numeric" : "decimal";
  const tier = draft.provider === "manual" ? null : confidenceTier(draft.confidence);

  return (
    <div className="space-y-4">
      <section className="app-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="card-title">{t("documents.invoiceDetails")}</h2>
          {tier ? (
            <span className={`badge badge-${tier.tone}`} title={t("documents.estimatedFromHowClearTheText")}>
              {t("documents.confidence2", { value: t(tier.label).toLowerCase(), value2: Math.round(draft.confidence * 100) })}
            </span>
          ) : (
            <span className="badge badge-neutral">{t("common.manualEntry")}</span>
          )}
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <Field id="d-supplier" label={t("common.supplier")} value={supplierName} onChange={setSupplier} />
          <Field id="d-number" label={t("documents.invoiceNumber")} value={invoiceNumber} onChange={setNumber} />
          <div>
            <label htmlFor="d-date" className="label">{t("documents.invoiceDate")}</label>
            <input id="d-date" type="date" className="input" value={documentDate} onChange={(e) => setDate(e.target.value)} />
          </div>
          <Field id="d-total" label={t("documents.totalToPay", { currency: symbol })} value={totalText} onChange={(v) => setTotal(typed(v))} inputMode={amountMode} hint={totalMinor ? fmt.money(totalMinor, currency) : undefined} />
          <Field id="d-ship" label={t("common.shippingFee", { currency: symbol })} value={shippingText} onChange={(v) => setShipping(typed(v))} inputMode={amountMode} />
          <div>
            <label htmlFor="d-currency" className="label">{t("region.invoiceCurrency")}</label>
            <select id="d-currency" className="input" value={currency} onChange={(e) => changeCurrency(e.target.value)}>
              <CurrencyOptions />
            </select>
          </div>
        </div>
        {draft.warnings.filter((w) => w !== "TOTAL_MISMATCH").length > 0 && (
          <ul className="mt-3 space-y-1 text-[12.5px] text-muted">
            {draft.warnings
              .filter((w) => w !== "TOTAL_MISMATCH")
              .map((w) => (
                <li key={w} className="flex items-center gap-1.5">
                  <AlertTriangle size={14} className="shrink-0 text-warning" /> {t(WARNING_TEXT[w] ?? w)}
                </li>
              ))}
          </ul>
        )}
      </section>

      <section className="app-card overflow-hidden">
        <div className="flex items-center justify-between gap-2 border-b border-line-soft px-5 py-4">
          <h2 className="card-title">{t("documents.items", { count: lines.length })}</h2>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() =>
              setLines((ls) => [
                ...ls,
                { key: `n${Date.now()}`, sourceIndex: null, rawName: "", productId: "", qty: "1", unit: "", unitsPerUnit: "1", unitCost: "", lineTotal: "", include: true, confidence: null, warnings: [], candidates: [], evidence: t("documents.enteredByHand") },
              ])
            }
          >
            <Plus size={15} />{" "}{t("documents.addLine")}
          </button>
        </div>
        {lines.length === 0 ? (
          <p className="px-5 py-8 text-center text-[13px] text-muted">{t("documents.noLinesYetPressAddLine")}</p>
        ) : (
          <ol className="divide-y divide-line-soft">
            {lines.map((l, idx) => {
              const product = byId.get(l.productId);
              const q = toNum(l.qty);
              const base = q > 0 ? q * Number(l.unitsPerUnit || 1) : null;
              const arithmeticOff =
                minorOf(l.unitCost) !== "" && minorOf(l.lineTotal) !== "" && q > 0 && Math.abs(q * Number(minorOf(l.unitCost)) - Number(minorOf(l.lineTotal))) > Math.max(1, Number(minorOf(l.lineTotal)) * 0.01);
              const lineTier = l.confidence === null ? null : confidenceTier(l.confidence);
              const problems = l.include ? lineProblems(l) : [];
              return (
                <li key={l.key} className={`px-5 py-4 ${l.include ? "" : "opacity-60"}`} data-testid="review-line">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="num text-[12px] text-subtle">#{idx + 1}</span>
                    <input aria-label={t("documents.nameOnTheInvoiceLine", { value: idx + 1 })} className="input h-9 min-w-0 flex-1 text-[13.5px]" value={l.rawName} onChange={(e) => update(l.key, { rawName: e.target.value })} placeholder={t("documents.nameOnTheInvoice")} />
                    {lineTier && <span className={`badge badge-${lineTier.tone}`} title={fmt.stored(l.evidence)}>{t(lineTier.label)}</span>}
                    <label className="flex min-h-[36px] cursor-pointer items-center gap-1.5 text-[12.5px] text-muted">
                      <input type="checkbox" checked={l.include} onChange={(e) => update(l.key, { include: e.target.checked })} />{" "}{t("documents.addToStock")}
                    </label>
                    {l.sourceIndex === null && (
                      <button type="button" className="icon-btn" aria-label={t("documents.deleteLine", { value: idx + 1 })} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                        <Trash2 size={15} />
                      </button>
                    )}
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-3 xl:grid-cols-6">
                    <div className="col-span-2 xl:col-span-3">
                      <label htmlFor={`p-${l.key}`} className="label">{t("documents.productInTheStore")}</label>
                      <select id={`p-${l.key}`} className="input" value={l.productId} onChange={(e) => chooseProduct(l, e.target.value)}>
                        <option value="">{t("documents.chooseAProduct2")}</option>
                        {l.candidates.length > 0 && (
                          <optgroup label={t("common.suggested")}>
                            {l.candidates.filter((c) => byId.has(c.productId)).map((c) => (
                              <option key={`c-${c.productId}`} value={c.productId}>
                                {byId.get(c.productId)!.name} ({c.reason === "NAME" ? `${Math.round(c.score * 100)}%` : c.reason === "SKU" ? t("documents.sameSku") : t("documents.sameBarcode")})
                              </option>
                            ))}
                          </optgroup>
                        )}
                        <optgroup label={t("documents.allProducts")}>
                          {products.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} · {p.sku}
                            </option>
                          ))}
                        </optgroup>
                      </select>
                    </div>
                    <SmallField id={`q-${l.key}`} label={t("common.quantity")} value={l.qty} onChange={(v) => update(l.key, { qty: v.replace(/[^\d.,]/g, "") })} />
                    <SmallField id={`u-${l.key}`} label={t("documents.unitInvoice")} value={l.unit} onChange={(v) => update(l.key, { unit: v })} inputMode="text" />
                    <SmallField
                      id={`k-${l.key}`}
                      label={t("documents.per", { value: fmt.unit(product?.baseUnit) || t("documents.unit"), value2: l.unit || t("documents.unit") })}
                      value={l.unitsPerUnit}
                      onChange={(v) => update(l.key, { unitsPerUnit: digits(v) })}
                    />
                    <SmallField id={`c-${l.key}`} label={t("documents.unitPrice", { currency: symbol })} value={l.unitCost} inputMode={amountMode} onChange={(v) => update(l.key, { unitCost: typed(v) })} />
                    <SmallField id={`t-${l.key}`} label={t("documents.amount", { currency: symbol })} value={l.lineTotal} inputMode={amountMode} onChange={(v) => update(l.key, { lineTotal: typed(v) })} />
                    <div className="col-span-2 flex items-end xl:col-span-1">
                      <p className="pb-2 text-[12.5px] text-muted">
                        {t("documents.intoStock")}{" "}<span className="num font-[640] text-ink">{base !== null && Number.isFinite(base) ? fmt.qty(base) : "—"}</span> {fmt.unit(product?.baseUnit)}
                      </p>
                    </div>
                  </div>
                  {(problems.length > 0 || arithmeticOff || l.warnings.some((w) => w !== "ARITHMETIC_MISMATCH")) && (
                    <ul className="mt-2 space-y-0.5 text-[12px]">
                      {problems.map((p) => (
                        <li key={p} className="text-danger">{p}</li>
                      ))}
                      {arithmeticOff && <li className="text-muted">{t(WARNING_TEXT.ARITHMETIC_MISMATCH!)}</li>}
                      {l.warnings
                        .filter((w) => w !== "ARITHMETIC_MISMATCH")
                        .map((w) => (
                          <li key={w} className="text-muted">{t(WARNING_TEXT[w] ?? w)}</li>
                        ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ol>
        )}
        <div className="space-y-1 border-t border-line-soft bg-canvas px-5 py-3 text-[13px]">
          <p className="flex justify-between gap-3">
            <span className="text-muted">{t("documents.totalOfIncludedLines", { value: shippingFeeMinor ? t("documents.shippingFee") : "" })}</span>
            <span className="num font-[600]">{fmt.money(sum, currency)}</span>
          </p>
          {totalMismatch && (
            <p className="flex items-center gap-1.5 text-[12.5px] text-muted">
              <AlertTriangle size={14} className="text-warning" />{" "}{t("documents.differsFromTheInvoiceTotalCheck", { totalMinor: fmt.money(totalMinor, currency) })}
            </p>
          )}
        </div>
      </section>

      {error && (
        <p className="alert-error" role="alert">
          {error}
        </p>
      )}
      {canConfirm && openOrders.length > 0 && (
        <section className="app-card space-y-3 p-5">
          <h2 className="card-title">{t("documents.whichPurchaseOrderDoesThisInvoice")}</h2>
          <label htmlFor="doc-order" className="label">
            {t("documents.openPurchaseOrder")}
          </label>
          <select id="doc-order" className="input" value={linkOrderId} onChange={(e) => setLinkOrderId(e.target.value)}>
            <option value="">{t("documents.notLinkedToAnOrderThe")}</option>
            {openOrders.map((o) => (
              <option key={o.id} value={o.id}>
                {o.number} · {o.supplierName}
              </option>
            ))}
          </select>
          <p className="text-[12.5px] text-muted">
            {t("documents.linkedGoodsGoIntoStockOnly")}
          </p>
          {needsReason && !linkOrderId && (
            <div>
              <label htmlFor="doc-reason" className="label">
                {t("documents.whyTheInvoiceMustStillAdd")}
              </label>
              <input id="doc-reason" className="input" maxLength={300} value={unlinkedReason} onChange={(e) => setUnlinkedReason(e.target.value)} />
            </div>
          )}
        </section>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button type="button" className="btn btn-ghost" disabled={pending !== null} onClick={() => void save()}>
          <Save size={16} /> {pending === "save" ? t("common.saving") : t("documents.saveDraft")}
        </button>
        {canConfirm ? (
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending !== null || included.length === 0 || blocking.length > 0 || (needsReason && !linkOrderId && unlinkedReason.trim().length < 10)}
            onClick={() => setAsking(true)}
          >
            <PackageCheck size={16} />{" "}{t("documents.confirmAndAddToStock")}
          </button>
        ) : (
          <p className="text-[12.5px] text-muted">{t("documents.theStoreOwnerOrAManager")}</p>
        )}
      </div>
      {canConfirm && blocking.length > 0 && included.length > 0 && <p className="text-right text-[12.5px] text-muted">{t("documents.thingsToFixBeforeYouCan", { count: blocking.length })}</p>}

      <ConfirmDialog
        open={asking}
        title={t("documents.confirmAndAddToStock2")}
        confirmLabel={pending === "confirm" ? t("common.adding") : t("documents.addToStock")}
        pending={pending === "confirm"}
        onConfirm={() => void confirm()}
        onCancel={() => setAsking(false)}
      >
        <p className="text-[13px] text-muted">
          {t("documents.afterConfirmingTheDocumentCannotBe", { value: linkOrderId
            ? t("documents.theInvoiceWillBeLinkedTo")
            : t("documents.stockWillGoUpByThe") })}
        </p>
        <ul className="mt-3 space-y-1 text-[13px]">
          {receipt.map((r, i) => (
            <li key={i} className="flex justify-between gap-3">
              <span className="truncate">{r.product?.name ?? "—"}</span>
              <span className="num shrink-0 font-[600]">
                +{fmt.qty(r.units)} {fmt.unit(r.product?.baseUnit)}
              </span>
            </li>
          ))}
        </ul>
        {totalMismatch && <p className="mt-3 flex items-center gap-1.5 text-[12.5px] text-muted"><AlertTriangle size={14} className="text-warning" />{" "}{t("documents.theLinesDoNotAddUp2")}</p>}
        {!totalMismatch && totalMinor && <p className="mt-3 flex items-center gap-1.5 text-[12.5px] text-muted"><CheckCircle2 size={14} className="text-success" />{" "}{t("documents.theLinesAddUpToThe")}</p>}
      </ConfirmDialog>
    </div>
  );
}

function Field({ id, label, value, onChange, inputMode, hint }: { id: string; label: string; value: string; onChange: (v: string) => void; inputMode?: "numeric" | "decimal" | "text"; hint?: string }) {
  return (
    <div>
      <label htmlFor={id} className="label">{label}</label>
      <input id={id} className="input" value={value} inputMode={inputMode} onChange={(e) => onChange(e.target.value)} autoComplete="off" />
      {hint && <p className="hint mt-1">{hint}</p>}
    </div>
  );
}

function SmallField({ id, label, value, onChange, inputMode = "numeric" }: { id: string; label: string; value: string; onChange: (v: string) => void; inputMode?: "numeric" | "decimal" | "text" }) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="label truncate" title={label}>{label}</label>
      <input id={id} className="input num" value={value} inputMode={inputMode} onChange={(e) => onChange(e.target.value)} autoComplete="off" />
    </div>
  );
}
