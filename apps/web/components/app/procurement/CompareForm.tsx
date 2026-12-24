"use client";

import { useState } from "react";
import { formatVnd } from "@/lib/i18n/vi";
import { TRUST_LABEL } from "@/lib/i18n/procurement";
import { fmtDay, Labeled } from "./shared";

type Product = { id: string; name: string; sku: string; baseUnit: string };
type Candidate = {
  supplierName: string;
  unitPriceVnd: string;
  moqUnits: number;
  leadDays: number;
  landedTotalVnd: string;
  eligible: boolean;
  reason: string;
  expiresAt: string;
  rank: number;
  supplierTrust: { state: string; score: number | null; transactionCount: number };
};
type Result = { productId: string; productName: string; sku: string; baseUnit: string; qty: number; candidates: Candidate[] };

/** Compares confirmed quotes for chosen products. Quotes under the minimum order quantity are shown, marked, and never ranked first. */
export function CompareForm({ storeId, products }: { storeId: string; products: Product[] }) {
  const [picked, setPicked] = useState<string[]>([]);
  const [qty, setQty] = useState("10");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<Result[] | null>(null);

  async function compare(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (picked.length === 0) return setError("Chọn ít nhất một sản phẩm.");
    setBusy(true);
    setError(null);
    try {
      const url = `/api/v1/stores/${storeId}/quotes/compare?productIds=${encodeURIComponent(picked.join(","))}&qty=${encodeURIComponent(qty)}`;
      const res = await fetch(url, { credentials: "same-origin" });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.data) {
        setResults(null);
        return setError(json?.error?.message ?? "Không so sánh được. Hãy thử lại.");
      }
      setResults(json.data as Result[]);
    } catch {
      setError("Lỗi mạng. Hãy thử lại.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <form onSubmit={compare} noValidate className="space-y-4">
        <fieldset>
          <legend className="fieldset-title">Sản phẩm cần so sánh</legend>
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
            <Labeled id="cmp-qty" label="Số lượng cần mua">
              <input id="cmp-qty" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} className="input" />
            </Labeled>
          </div>
          <button type="submit" disabled={busy} className="btn btn-primary w-full sm:w-auto">
            {busy ? "Đang so sánh…" : "So sánh báo giá"}
          </button>
        </div>
        {error ? (
          <p role="alert" className="alert-error">
            {error}
          </p>
        ) : null}
      </form>

      {results === null ? null : results.length === 0 ? (
        <p className="text-[13px] text-muted">Chưa có báo giá đã xác nhận cho các sản phẩm này.</p>
      ) : (
        results.map((r) => (
          <section key={r.productId} className="app-card p-4">
            <h3 className="mb-3 text-[15px] font-[620]">
              {r.productName} <span className="text-subtle">· {r.qty} {r.baseUnit}</span>
            </h3>
            {r.candidates.length === 0 ? (
              <p className="text-[13px] text-muted">Không có báo giá đã xác nhận cho sản phẩm này.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Nhà cung cấp</th>
                      <th className="text-right">Đơn giá</th>
                      <th className="text-right">Tổng gồm phí giao</th>
                      <th>Điều kiện</th>
                      <th className="text-right">Ngày giao</th>
                      <th>Tin cậy</th>
                      <th>Hạn báo giá</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.candidates.map((c) => (
                      <tr key={`${c.supplierName}-${c.rank}-${c.unitPriceVnd}`}>
                        <td>
                          {c.supplierName}
                          {c.rank === 1 && c.eligible ? <span className="badge badge-success ml-2">Gợi ý</span> : null}
                        </td>
                        <td className="text-right tabular-nums">{formatVnd(c.unitPriceVnd)}</td>
                        <td className="text-right tabular-nums">{formatVnd(c.landedTotalVnd)}</td>
                        <td>{c.eligible ? "Đủ số lượng tối thiểu" : <span className="badge badge-warning">{c.reason}</span>}</td>
                        <td className="text-right">{c.leadDays} ngày</td>
                        <td className="text-[12.5px]">
                          {c.supplierTrust.state === "SCORED" && c.supplierTrust.score !== null
                            ? `${c.supplierTrust.score}/100`
                            : TRUST_LABEL[c.supplierTrust.state] ?? "—"}
                        </td>
                        <td>{fmtDay(c.expiresAt)}</td>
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
