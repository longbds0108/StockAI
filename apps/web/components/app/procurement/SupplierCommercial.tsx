"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { useToast } from "@/components/ui/Toast";
import { ErrorBox, Labeled } from "./shared";

type Product = { id: string; name: string; sku: string; baseUnit: string };

/** Adds or updates a catalog price. Each change is recorded in the price history on the server. */
export function CatalogForm({ storeId, supplierId, products }: { storeId: string; supplierId: string; products: Product[] }) {
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const body = {
      productId: String(fd.get("productId") ?? ""),
      unitPriceVnd: String(fd.get("unitPriceVnd") ?? "").trim(),
      moqUnits: String(fd.get("moqUnits") ?? "1").trim(),
      leadDays: String(fd.get("leadDays") ?? "1").trim(),
    };
    setPending(true);
    setError(null);
    const r = await apiWrite("PUT", `/api/v1/stores/${storeId}/suppliers/${supplierId}/catalog`, body, { key: idem.keyFor(JSON.stringify(body)) });
    setPending(false);
    if (!r.ok) return setError(r.error);
    idem.reset();
    toast("Đã lưu giá nhập");
    router.refresh();
  }

  if (products.length === 0) return <p className="text-[13px] text-muted">Thêm sản phẩm trước khi nhập giá.</p>;
  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-4 sm:grid-cols-2">
      <ErrorBox error={error} />
      <div className="sm:col-span-2">
        <Labeled id="c-product" label="Sản phẩm">
          <select id="c-product" name="productId" required className="input" defaultValue={products[0]?.id}>
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.sku})
              </option>
            ))}
          </select>
        </Labeled>
      </div>
      <Labeled id="c-price" label="Giá nhập (₫ mỗi đơn vị)">
        <input id="c-price" name="unitPriceVnd" inputMode="numeric" required className="input" />
      </Labeled>
      <Labeled id="c-moq" label="Số lượng đặt tối thiểu">
        <input id="c-moq" name="moqUnits" inputMode="numeric" defaultValue="1" className="input" />
      </Labeled>
      <Labeled id="c-lead" label="Số ngày giao">
        <input id="c-lead" name="leadDays" inputMode="numeric" defaultValue="2" className="input" />
      </Labeled>
      <div className="flex items-end">
        <button type="submit" disabled={pending} className="btn btn-primary w-full sm:w-auto">
          {pending ? "Đang lưu…" : "Lưu giá"}
        </button>
      </div>
    </form>
  );
}

type CatalogLine = { productId: string; productName: string; sku: string; baseUnit: string; unitPriceVnd: string; moqUnits: number; leadDays: number };
type RowState = { on: boolean; price: string; moq: string; lead: string };

/** A draft quote from the supplier's catalog. Only a confirmed quote can price an order. */
export function QuoteForm({ storeId, supplierId, catalog, defaultExpiry }: { storeId: string; supplierId: string; catalog: CatalogLine[]; defaultExpiry: string }) {
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [rows, setRows] = useState<Record<string, RowState>>(() =>
    Object.fromEntries(catalog.map((c) => [c.productId, { on: true, price: c.unitPriceVnd, moq: String(c.moqUnits), lead: String(c.leadDays) }])),
  );

  const set = (id: string, patch: Partial<RowState>) => setRows((r) => ({ ...r, [id]: { ...r[id]!, ...patch } }));

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const lines = catalog
      .filter((c) => rows[c.productId]?.on)
      .map((c) => ({
        productId: c.productId,
        unitPriceVnd: rows[c.productId]!.price.trim(),
        moqUnits: rows[c.productId]!.moq.trim(),
        leadDays: rows[c.productId]!.lead.trim(),
      }));
    const expiry = String(fd.get("expiry") ?? "");
    const body = {
      supplierId,
      expiresAt: `${expiry}T23:59:59+07:00`,
      shippingFeeVnd: String(fd.get("shippingFeeVnd") ?? "0").trim() || "0",
      deliveryTerms: String(fd.get("deliveryTerms") ?? "").trim() || null,
      note: String(fd.get("note") ?? "").trim() || null,
      lines,
    };
    setPending(true);
    setError(null);
    const r = await apiWrite("POST", `/api/v1/stores/${storeId}/quotes`, body, { key: idem.keyFor(JSON.stringify(body)) });
    setPending(false);
    if (!r.ok) return setError(r.error);
    idem.reset();
    toast("Đã tạo báo giá nháp. Hãy kiểm tra và xác nhận.");
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      <ErrorBox error={error} />
      <div className="overflow-x-auto">
        <table className="data-table">
          <thead>
            <tr>
              <th>Đưa vào báo giá</th>
              <th>Sản phẩm</th>
              <th className="text-right">Giá (₫)</th>
              <th className="text-right">Tối thiểu</th>
              <th className="text-right">Số ngày giao</th>
            </tr>
          </thead>
          <tbody>
            {catalog.map((c) => {
              const r = rows[c.productId]!;
              return (
                <tr key={c.productId}>
                  <td>
                    <input type="checkbox" aria-label={`Đưa ${c.productName} vào báo giá`} checked={r.on} onChange={(e) => set(c.productId, { on: e.target.checked })} />
                  </td>
                  <td>{c.productName}</td>
                  <td className="text-right">
                    <input aria-label={`Giá ${c.productName}`} inputMode="numeric" className="input w-32 text-right" value={r.price} onChange={(e) => set(c.productId, { price: e.target.value })} />
                  </td>
                  <td className="text-right">
                    <input aria-label={`Tối thiểu ${c.productName}`} inputMode="numeric" className="input w-24 text-right" value={r.moq} onChange={(e) => set(c.productId, { moq: e.target.value })} />
                  </td>
                  <td className="text-right">
                    <input aria-label={`Số ngày giao ${c.productName}`} inputMode="numeric" className="input w-24 text-right" value={r.lead} onChange={(e) => set(c.productId, { lead: e.target.value })} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Labeled id="q-expiry" label="Hạn báo giá" hint="Tối đa 180 ngày.">
          <input id="q-expiry" name="expiry" type="date" required defaultValue={defaultExpiry} className="input" />
        </Labeled>
        <Labeled id="q-ship" label="Phí vận chuyển (₫)">
          <input id="q-ship" name="shippingFeeVnd" inputMode="numeric" defaultValue="0" className="input" />
        </Labeled>
        <Labeled id="q-terms" label="Điều kiện giao">
          <input id="q-terms" name="deliveryTerms" maxLength={300} className="input" />
        </Labeled>
      </div>
      <button type="submit" disabled={pending} className="btn btn-primary w-full sm:w-auto">
        {pending ? "Đang lưu…" : "Tạo báo giá nháp"}
      </button>
    </form>
  );
}

/** Confirms a draft quote. Uses the quote version (If-Match) so a stale screen cannot confirm an old draft. */
export function QuoteConfirmButton({ storeId, quoteId, version }: { storeId: string; quoteId: string; version: number }) {
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  async function confirm() {
    setPending(true);
    setError(null);
    const r = await apiWrite("POST", `/api/v1/stores/${storeId}/quotes/${quoteId}/confirm`, {}, { key: idem.keyFor(quoteId), ifMatch: version });
    setPending(false);
    if (!r.ok) return setError(r.error);
    idem.reset();
    toast("Đã xác nhận báo giá");
    router.refresh();
  }
  return (
    <div className="flex flex-col items-end gap-1">
      <button type="button" onClick={confirm} disabled={pending} className="btn btn-ghost btn-sm">
        {pending ? "Đang xác nhận…" : "Xác nhận báo giá"}
      </button>
      {error ? <ErrorBox error={error} /> : null}
    </div>
  );
}
