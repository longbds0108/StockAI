"use client";

import { Form } from "@/components/ui/Form";
import { useI18n } from "@/lib/i18n/client";
import { useState } from "react";
import { TRUST_LABEL } from "@/lib/i18n/procurement";
import { Labeled } from "./shared";

type Product = { id: string; name: string; sku: string; baseUnit: string };
type Candidate = {
  supplierName: string;
  currency: string;
  unitPriceMinor: string;
  moqUnits: number;
  leadDays: number;
  landedTotalMinor: string;
  estimate: { currency: string; minor: string; asOf: string; stale: boolean; assumesPeg: boolean; synthetic: boolean } | null;
  eligible: boolean;
  reason: string;
  expiresAt: string;
  rank: number;
  supplierTrust: { state: string; score: number | null; transactionCount: number };
};
type Result = { productId: string; productName: string; sku: string; baseUnit: string; qty: number; comparison: "EXACT" | "ESTIMATED" | "NOT_COMPARABLE"; candidates: Candidate[] };

/** Compares confirmed quotes for chosen products. Quotes under the minimum order quantity are shown, marked, and never ranked first. */
export function CompareForm({ storeId, products }: { storeId: string; products: Product[] }) {
  const { t, fmt } = useI18n();
  const [picked, setPicked] = useState<string[]>([]);
  const [qty, setQty] = useState("10");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<Result[] | null>(null);

  async function compare(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (picked.length === 0) return setError(t("orders.chooseAtLeastOneProduct"));
    setBusy(true);
    setError(null);
    try {
      const url = `/api/v1/stores/${storeId}/quotes/compare?productIds=${encodeURIComponent(picked.join(","))}&qty=${encodeURIComponent(qty)}`;
      const res = await fetch(url, { credentials: "same-origin" });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.data) {
        setResults(null);
        return setError(json?.error?.code ? fmt.error(json.error.code) : t("orders.theQuotesCouldNotBeCompared"));
      }
      setResults(json.data as Result[]);
    } catch {
      setError(t("orders.networkErrorTryAgain"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <Form onSubmit={compare} noValidate className="space-y-4">
        <fieldset>
          <legend className="fieldset-title">{t("orders.productsToCompare")}</legend>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {products.map((p) => (
              <label key={p.id} className="flex min-h-10 items-center gap-2 rounded-lg border border-line-soft px-3 text-[13.5px]">
                <input
                  type="checkbox"
                  checked={picked.includes(p.id)}
                  onChange={(e) => setPicked((cur) => (e.target.checked ? [...cur, p.id] : cur.filter((x) => x !== p.id)))}
                />
                <span>
                  {p.name} <span className="text-subtle">· {p.sku}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
          <div className="sm:w-48">
            <Labeled id="cmp-qty" label={t("orders.quantityToBuy")}>
              <input id="cmp-qty" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} className="input" />
            </Labeled>
          </div>
          <button type="submit" disabled={busy} className="btn btn-primary w-full sm:w-auto">
            {busy ? t("orders.comparing") : t("common.compareQuotes")}
          </button>
        </div>
        {error ? (
          <p role="alert" className="alert-error">
            {error}
          </p>
        ) : null}
      </Form>

      {results === null ? null : results.length === 0 ? (
        <p className="text-[13px] text-muted">{t("orders.thereAreNoConfirmedQuotesFor")}</p>
      ) : (
        results.map((r) => (
          <section key={r.productId} className="app-card p-4">
            <h3 className="mb-3 text-[15px] font-[620]">
              {r.productName} <span className="text-subtle">· {r.qty} {fmt.unit(r.baseUnit)}</span>
            </h3>
            {r.comparison === "EXACT" ? null : (
              <p role="note" className="mb-3 text-[12.5px] text-muted">
                {t(r.comparison === "ESTIMATED" ? "fx.comparisonEstimated" : "fx.comparisonNotPossible")}
                {r.candidates.some((c) => c.estimate?.assumesPeg) ? ` ${t("fx.pegNote")}` : ""}
                {r.candidates.some((c) => c.estimate?.synthetic) ? " DEMO." : ""}
              </p>
            )}
            {r.candidates.length === 0 ? (
              <p className="text-[13px] text-muted">{t("orders.thereAreNoConfirmedQuotesFor2")}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>{t("common.supplier")}</th>
                      <th className="text-right">{t("common.unitPrice")}</th>
                      <th className="text-right">{t("orders.totalWithDelivery")}</th>
                      <th>{t("orders.condition")}</th>
                      <th className="text-right">{t("orders.deliveryDays")}</th>
                      <th>{t("orders.reliability")}</th>
                      <th>{t("common.quoteValidUntil")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.candidates.map((c) => (
                      <tr key={`${c.supplierName}-${c.rank}-${c.unitPriceMinor}`}>
                        <td>
                          {c.supplierName}
                          {c.rank === 1 && c.eligible && r.comparison !== "NOT_COMPARABLE" ? <span className="badge badge-success ml-2">{t("common.suggested")}</span> : null}
                        </td>
                        <td className="text-right tabular-nums">{fmt.money(c.unitPriceMinor, c.currency)}</td>
                        <td className="text-right tabular-nums">
                          {fmt.money(c.landedTotalMinor, c.currency)}
                          {c.estimate ? <span className="block text-[12px] text-subtle">≈ {fmt.money(c.estimate.minor, c.estimate.currency)}</span> : null}
                        </td>
                        <td>{c.eligible ? t("orders.minimumQuantityReached") : <span className="badge badge-warning">{c.reason}</span>}</td>
                        <td className="text-right">{t("common.days", { leadDays: c.leadDays })}</td>
                        <td className="text-[12.5px]">
                          {c.supplierTrust.state === "SCORED" && c.supplierTrust.score !== null
                            ? `${c.supplierTrust.score}/100`
                            : t(TRUST_LABEL[c.supplierTrust.state] ?? "—")}
                        </td>
                        <td>{fmt.day(c.expiresAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        ))
      )}
    </div>
  );
}
