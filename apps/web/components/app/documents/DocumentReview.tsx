"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, PackageCheck, Plus, Save, Trash2 } from "lucide-react";
import { suggestUnitsPerUnit, type ProductCandidate } from "@stockai/domain";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/Toast";
import { apiWrite, useIdempotencyKey } from "@/lib/client/api";
import { confidenceTier, errorText, formatQty, formatVnd } from "@/lib/i18n/vi";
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
  unitCostMinor: string;
  lineTotalMinor: string;
  include: boolean;
  confidence: number | null;
  warnings: string[];
  candidates: ProductCandidate[];
  evidence: string;
};

const WARNING_TEXT: Record<string, string> = {
  ARITHMETIC_MISMATCH: "Số lượng × đơn giá không khớp thành tiền",
  PRICE_INFERRED: "Đơn giá tính từ thành tiền, cần kiểm tra",
  LOW_OCR_CONFIDENCE: "Chữ đọc được không rõ",
  DECIMAL_QTY: "Số lượng có phần lẻ",
  NO_LINES: "Không tìm thấy dòng hàng nào: hãy thêm dòng",
  NO_TOTAL: "Không thấy tổng tiền",
  TOTAL_MISMATCH: "Tổng các dòng không khớp tổng tiền hóa đơn",
  NO_SUPPLIER: "Không thấy tên nhà cung cấp",
  NO_DATE: "Không thấy ngày hóa đơn",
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
  const [totalMinor, setTotal] = useState(d.totalMinor ?? "");
  const [shippingFeeMinor, setShipping] = useState(d.shippingFeeMinor ?? "");
  const [lines, setLines] = useState<Line[]>(() =>
    d.lines.map((l, i) => ({
      key: `s${i}`,
      sourceIndex: i,
      rawName: l.rawName,
      productId: l.productId ?? "",
      qty: String(l.qty),
      unit: l.unit ?? "",
      unitsPerUnit: String(l.unitsPerUnit),
      unitCostMinor: l.unitCostMinor ?? "",
      lineTotalMinor: l.lineTotalMinor ?? "",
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
    if (!l.productId) out.push("Chọn sản phẩm");
    if (!(q > 0)) out.push("Số lượng phải lớn hơn 0");
    else if (!Number.isInteger(q * u)) out.push("Số lượng quy đổi phải là số nguyên");
    if (!(Number.isInteger(u) && u >= 1)) out.push("Quy đổi phải là số nguyên ≥ 1");
    return out;
  };
  const blocking = included.flatMap((l) => lineProblems(l).map((m) => `${l.rawName}: ${m}`));
  const sum = included.reduce((s, l) => s + (Number(l.lineTotalMinor) || 0), 0) + (Number(shippingFeeMinor) || 0);
  const totalMismatch = totalMinor !== "" && included.length > 0 && Math.abs(sum - Number(totalMinor)) > Math.max(1, Number(totalMinor) * 0.01);
  const receipt = included
    .filter((l) => l.productId && toNum(l.qty) > 0)
    .map((l) => ({ product: byId.get(l.productId), units: toNum(l.qty) * Number(l.unitsPerUnit) }));

  function payload() {
    return {
      supplierName: supplierName.trim() || null,
      invoiceNumber: invoiceNumber.trim() || null,
      documentDate: documentDate || null,
      totalMinor: digits(totalMinor) || null,
      shippingFeeMinor: digits(shippingFeeMinor) || null,
      lines: lines.map((l) => ({
        sourceIndex: l.sourceIndex,
        rawName: l.rawName.trim() || "Dòng nhập tay",
        productId: l.productId || null,
        qty: toNum(l.qty) > 0 ? toNum(l.qty) : 1,
        unit: l.unit.trim() || null,
        unitsPerUnit: Number(l.unitsPerUnit) >= 1 ? Math.floor(Number(l.unitsPerUnit)) : 1,
        unitCostMinor: digits(l.unitCostMinor) || null,
        lineTotalMinor: digits(l.lineTotalMinor) || null,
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
    if (!r.ok) return setError(r.error.code === "VERSION_CONFLICT" ? "Bản nháp vừa được người khác sửa. Tải lại trang để xem bản mới." : errorText(r.error.code));
    saveKey.reset();
    toast("Đã lưu nháp");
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
      if (r.error.code === "VERSION_CONFLICT") return setError("Bản nháp vừa thay đổi hoặc đã được xác nhận. Tải lại trang.");
      if (r.error.code === "VALIDATION_FAILED") return setError("Còn dòng chưa hợp lệ: chọn sản phẩm và số lượng cho mọi dòng được nhập kho.");
      if (r.error.code === "INVOICE_MATCHES_ORDER") {
        setNeedsReason(true);
        const numbers = (r.error.details as unknown as { orderNumbers?: string[] } | undefined)?.orderNumbers ?? [];
        return setError(
          `Hóa đơn này khớp với đơn đang mở ${numbers.join(", ")}. Hãy gắn hóa đơn vào đơn đó, hoặc ghi lý do vì sao hóa đơn vẫn phải cộng kho (ít nhất 10 ký tự).`,
        );
      }
      if (r.error.code === "INVOICE_SUPPLIER_MISMATCH") return setError("Nhà cung cấp trên hóa đơn không khớp với đơn đã chọn.");
      return setError(errorText(r.error.code));
    }
    if (linkOrderId) {
      toast("Đã gắn hóa đơn với đơn nhập. Hàng sẽ được cộng vào kho khi ghi nhận phiếu nhập.");
    } else {
      toast(`Đã nhập kho ${formatQty(r.data.receivedUnits)} đơn vị từ ${r.data.movements} dòng`);
    }
    router.refresh();
  }

  const tier = draft.provider === "manual" ? null : confidenceTier(draft.confidence);

  return (
    <div className="space-y-4">
      <section className="app-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="card-title">Thông tin hóa đơn</h2>
          {tier ? (
            <span className={`badge badge-${tier.tone}`} title="Ước lượng từ độ rõ của chữ và việc khớp số; không phải xác suất đúng">
              Độ tin cậy {tier.label.toLowerCase()} · {Math.round(draft.confidence * 100)}%
            </span>
          ) : (
            <span className="badge badge-neutral">Nhập tay</span>
          )}
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <Field id="d-supplier" label="Nhà cung cấp" value={supplierName} onChange={setSupplier} />
          <Field id="d-number" label="Số hóa đơn" value={invoiceNumber} onChange={setNumber} />
          <div>
            <label htmlFor="d-date" className="label">Ngày hóa đơn</label>
            <input id="d-date" type="date" className="input" value={documentDate} onChange={(e) => setDate(e.target.value)} />
          </div>
          <Field id="d-total" label="Tổng tiền thanh toán (₫)" value={totalMinor} onChange={(v) => setTotal(digits(v))} inputMode="numeric" hint={totalMinor ? formatVnd(totalMinor) : undefined} />
          <Field id="d-ship" label="Phí vận chuyển (₫)" value={shippingFeeMinor} onChange={(v) => setShipping(digits(v))} inputMode="numeric" />
        </div>
        {draft.warnings.filter((w) => w !== "TOTAL_MISMATCH").length > 0 && (
          <ul className="mt-3 space-y-1 text-[12.5px] text-muted">
            {draft.warnings
              .filter((w) => w !== "TOTAL_MISMATCH")
              .map((w) => (
                <li key={w} className="flex items-center gap-1.5">
                  <AlertTriangle size={14} className="shrink-0 text-warning" /> {WARNING_TEXT[w] ?? w}
                </li>
              ))}
          </ul>
        )}
      </section>

      <section className="app-card overflow-hidden">
        <div className="flex items-center justify-between gap-2 border-b border-line-soft px-5 py-4">
          <h2 className="card-title">Dòng hàng ({lines.length})</h2>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() =>
              setLines((ls) => [
                ...ls,
                { key: `n${Date.now()}`, sourceIndex: null, rawName: "", productId: "", qty: "1", unit: "", unitsPerUnit: "1", unitCostMinor: "", lineTotalMinor: "", include: true, confidence: null, warnings: [], candidates: [], evidence: "nhập tay" },
              ])
            }
          >
            <Plus size={15} /> Thêm dòng
          </button>
        </div>
        {lines.length === 0 ? (
          <p className="px-5 py-8 text-center text-[13px] text-muted">Chưa có dòng nào. Bấm “Thêm dòng” và nhập theo hóa đơn bên cạnh.</p>
        ) : (
          <ol className="divide-y divide-line-soft">
            {lines.map((l, idx) => {
              const product = byId.get(l.productId);
              const q = toNum(l.qty);
              const base = q > 0 ? q * Number(l.unitsPerUnit || 1) : null;
              const arithmeticOff =
                l.unitCostMinor !== "" && l.lineTotalMinor !== "" && q > 0 && Math.abs(q * Number(l.unitCostMinor) - Number(l.lineTotalMinor)) > Math.max(1, Number(l.lineTotalMinor) * 0.01);
              const t = l.confidence === null ? null : confidenceTier(l.confidence);
              const problems = l.include ? lineProblems(l) : [];
              return (
                <li key={l.key} className={`px-5 py-4 ${l.include ? "" : "opacity-60"}`} data-testid="review-line">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="num text-[12px] text-subtle">#{idx + 1}</span>
                    <input aria-label={`Tên trên hóa đơn, dòng ${idx + 1}`} className="input h-9 min-w-0 flex-1 text-[13.5px]" value={l.rawName} onChange={(e) => update(l.key, { rawName: e.target.value })} placeholder="Tên trên hóa đơn" />
                    {t && <span className={`badge badge-${t.tone}`} title={l.evidence}>{t.label}</span>}
                    <label className="flex min-h-[36px] cursor-pointer items-center gap-1.5 text-[12.5px] text-muted">
                      <input type="checkbox" checked={l.include} onChange={(e) => update(l.key, { include: e.target.checked })} /> Nhập kho
                    </label>
                    {l.sourceIndex === null && (
                      <button type="button" className="icon-btn" aria-label={`Xóa dòng ${idx + 1}`} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                        <Trash2 size={15} />
                      </button>
                    )}
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-3 xl:grid-cols-6">
                    <div className="col-span-2 xl:col-span-3">
                      <label htmlFor={`p-${l.key}`} className="label">Sản phẩm trong cửa hàng</label>
                      <select id={`p-${l.key}`} className="input" value={l.productId} onChange={(e) => chooseProduct(l, e.target.value)}>
                        <option value="">— Chọn sản phẩm —</option>
                        {l.candidates.length > 0 && (
                          <optgroup label="Gợi ý">
                            {l.candidates.filter((c) => byId.has(c.productId)).map((c) => (
                              <option key={`c-${c.productId}`} value={c.productId}>
                                {byId.get(c.productId)!.name} ({c.reason === "NAME" ? `${Math.round(c.score * 100)}%` : c.reason === "SKU" ? "trùng SKU" : "trùng mã vạch"})
                              </option>
                            ))}
                          </optgroup>
                        )}
                        <optgroup label="Tất cả sản phẩm">
                          {products.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} · {p.sku}
                            </option>
                          ))}
                        </optgroup>
                      </select>
                    </div>
                    <SmallField id={`q-${l.key}`} label="Số lượng" value={l.qty} onChange={(v) => update(l.key, { qty: v.replace(/[^\d.,]/g, "") })} />
                    <SmallField id={`u-${l.key}`} label="Đơn vị (HĐ)" value={l.unit} onChange={(v) => update(l.key, { unit: v })} inputMode="text" />
                    <SmallField
                      id={`k-${l.key}`}
                      label={`${product?.baseUnit ?? "đơn vị"} mỗi ${l.unit || "đơn vị"}`}
                      value={l.unitsPerUnit}
                      onChange={(v) => update(l.key, { unitsPerUnit: digits(v) })}
                    />
                    <SmallField id={`c-${l.key}`} label="Đơn giá (₫)" value={l.unitCostMinor} onChange={(v) => update(l.key, { unitCostMinor: digits(v) })} />
                    <SmallField id={`t-${l.key}`} label="Thành tiền (₫)" value={l.lineTotalMinor} onChange={(v) => update(l.key, { lineTotalMinor: digits(v) })} />
                    <div className="col-span-2 flex items-end xl:col-span-1">
                      <p className="pb-2 text-[12.5px] text-muted">
                        Nhập kho: <span className="num font-[640] text-ink">{base !== null && Number.isFinite(base) ? formatQty(base) : "—"}</span> {product?.baseUnit ?? ""}
                      </p>
                    </div>
                  </div>
                  {(problems.length > 0 || arithmeticOff || l.warnings.some((w) => w !== "ARITHMETIC_MISMATCH")) && (
                    <ul className="mt-2 space-y-0.5 text-[12px]">
                      {problems.map((p) => (
                        <li key={p} className="text-danger">{p}</li>
                      ))}
                      {arithmeticOff && <li className="text-muted">{WARNING_TEXT.ARITHMETIC_MISMATCH}</li>}
                      {l.warnings
                        .filter((w) => w !== "ARITHMETIC_MISMATCH")
                        .map((w) => (
                          <li key={w} className="text-muted">{WARNING_TEXT[w] ?? w}</li>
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
            <span className="text-muted">Tổng các dòng được nhập{shippingFeeMinor ? " + phí vận chuyển" : ""}</span>
            <span className="num font-[600]">{formatVnd(sum)}</span>
          </p>
          {totalMismatch && (
            <p className="flex items-center gap-1.5 text-[12.5px] text-muted">
              <AlertTriangle size={14} className="text-warning" /> Lệch so với tổng tiền hóa đơn ({formatVnd(totalMinor)}). Kiểm tra lại từng dòng.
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
          <h2 className="card-title">Hóa đơn này thuộc đơn nhập nào?</h2>
          <label htmlFor="doc-order" className="label">
            Đơn nhập đang mở
          </label>
          <select id="doc-order" className="input" value={linkOrderId} onChange={(e) => setLinkOrderId(e.target.value)}>
            <option value="">Không gắn với đơn (hóa đơn tự cộng kho)</option>
            {openOrders.map((o) => (
              <option key={o.id} value={o.id}>
                {o.number} · {o.supplierName}
              </option>
            ))}
          </select>
          <p className="text-[12.5px] text-muted">
            Gắn với đơn: hàng chỉ vào kho khi ghi nhận phiếu nhập của đơn đó, không cộng hai lần. Không gắn: hóa đơn tự cộng kho, và hệ thống sẽ chặn nếu nó khớp đơn đang mở.
          </p>
          {needsReason && !linkOrderId && (
            <div>
              <label htmlFor="doc-reason" className="label">
                Lý do vẫn cộng kho từ hóa đơn (ít nhất 10 ký tự)
              </label>
              <input id="doc-reason" className="input" maxLength={300} value={unlinkedReason} onChange={(e) => setUnlinkedReason(e.target.value)} />
            </div>
          )}
        </section>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button type="button" className="btn btn-ghost" disabled={pending !== null} onClick={() => void save()}>
          <Save size={16} /> {pending === "save" ? "Đang lưu…" : "Lưu nháp"}
        </button>
        {canConfirm ? (
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending !== null || included.length === 0 || blocking.length > 0 || (needsReason && !linkOrderId && unlinkedReason.trim().length < 10)}
            onClick={() => setAsking(true)}
          >
            <PackageCheck size={16} /> Xác nhận nhập kho
          </button>
        ) : (
          <p className="text-[12.5px] text-muted">Chủ cửa hàng hoặc quản lý sẽ xác nhận nhập kho.</p>
        )}
      </div>
      {canConfirm && blocking.length > 0 && included.length > 0 && <p className="text-right text-[12.5px] text-muted">Còn {blocking.length} điểm cần sửa trước khi xác nhận.</p>}

      <ConfirmDialog
        open={asking}
        title="Xác nhận nhập kho?"
        confirmLabel={pending === "confirm" ? "Đang nhập…" : "Nhập kho"}
        pending={pending === "confirm"}
        onConfirm={() => void confirm()}
        onCancel={() => setAsking(false)}
      >
        <p className="text-[13px] text-muted">
          {linkOrderId
            ? "Hóa đơn sẽ gắn với đơn nhập đã chọn. Tồn kho không tăng ở bước này; hàng vào kho khi ghi nhận phiếu nhập."
            : "Tồn kho sẽ tăng theo các dòng dưới đây."}{" "}
          Sau khi xác nhận, chứng từ không sửa được; sai sót được sửa bằng dòng điều chỉnh tồn kho.
        </p>
        <ul className="mt-3 space-y-1 text-[13px]">
          {receipt.map((r, i) => (
            <li key={i} className="flex justify-between gap-3">
              <span className="truncate">{r.product?.name ?? "—"}</span>
              <span className="num shrink-0 font-[600]">
                +{formatQty(r.units)} {r.product?.baseUnit}
              </span>
            </li>
          ))}
        </ul>
        {totalMismatch && <p className="mt-3 flex items-center gap-1.5 text-[12.5px] text-muted"><AlertTriangle size={14} className="text-warning" /> Tổng các dòng đang lệch tổng hóa đơn.</p>}
        {!totalMismatch && totalMinor && <p className="mt-3 flex items-center gap-1.5 text-[12.5px] text-muted"><CheckCircle2 size={14} className="text-success" /> Tổng các dòng khớp tổng hóa đơn.</p>}
      </ConfirmDialog>
    </div>
  );
}

function Field({ id, label, value, onChange, inputMode, hint }: { id: string; label: string; value: string; onChange: (v: string) => void; inputMode?: "numeric" | "text"; hint?: string }) {
  return (
    <div>
      <label htmlFor={id} className="label">{label}</label>
      <input id={id} className="input" value={value} inputMode={inputMode} onChange={(e) => onChange(e.target.value)} autoComplete="off" />
      {hint && <p className="hint mt-1">{hint}</p>}
    </div>
  );
}

function SmallField({ id, label, value, onChange, inputMode = "numeric" }: { id: string; label: string; value: string; onChange: (v: string) => void; inputMode?: "numeric" | "text" }) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="label truncate" title={label}>{label}</label>
      <input id={id} className="input num" value={value} inputMode={inputMode} onChange={(e) => onChange(e.target.value)} autoComplete="off" />
    </div>
  );
}
