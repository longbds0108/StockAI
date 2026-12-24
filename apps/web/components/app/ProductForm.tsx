"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiWrite, fieldErrors, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { errorText } from "@/lib/i18n/vi";
import type { ProductDto } from "@/lib/server/services/products";

type Props = { storeId: string; product?: ProductDto; canEdit: boolean; onDone?: () => void };

const num = (v: FormDataEntryValue | null) => {
  const s = String(v ?? "").trim();
  return s === "" ? null : Number(s);
};
const str = (v: FormDataEntryValue | null) => {
  const s = String(v ?? "").trim();
  return s === "" ? null : s;
};

export function ProductForm({ storeId, product, canEdit, onDone }: Props) {
  const router = useRouter();
  const idem = useIdempotencyKey();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [saved, setSaved] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = {
      sku: String(f.get("sku") ?? "").trim(),
      name: String(f.get("name") ?? "").trim(),
      barcode: str(f.get("barcode")),
      baseUnit: String(f.get("baseUnit") ?? "").trim(),
      packSize: num(f.get("packSize")) ?? 1,
      estimatedDailySales: str(f.get("estimatedDailySales")),
      safetyStock: num(f.get("safetyStock")) ?? 0,
      leadDays: num(f.get("leadDays")) ?? 1,
      minQty: num(f.get("minQty")),
      maxQty: num(f.get("maxQty")),
      priceVnd: str(f.get("priceVnd"))?.replace(/[.\s]/g, "") ?? null,
    };
    setPending(true);
    setError(null);
    setSaved(false);
    const key = idem.keyFor(JSON.stringify(body));
    const res = product
      ? await apiWrite<ProductDto>("PATCH", `/api/v1/stores/${storeId}/products/${product.id}`, body, { key, ifMatch: product.version })
      : await apiWrite<ProductDto>("POST", `/api/v1/stores/${storeId}/products`, body, { key });
    setPending(false);
    if (!res.ok) return setError(res.error);
    idem.reset();
    setSaved(true);
    if (!product) (e.target as HTMLFormElement).reset();
    router.refresh();
    onDone?.();
  }

  const fe = fieldErrors(error ?? undefined);
  const common = { fe, disabled: !canEdit };
  return (
    <form onSubmit={onSubmit} noValidate className="space-y-5">
      {error && <p role="alert" className="alert-error">{errorText(error.code)}</p>}
      {saved && <p role="status" className="alert-ok">Đã lưu.</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field {...common} name="name" label="Tên sản phẩm" def={product?.name} />
        <Field {...common} name="sku" label="Mã SKU" hint="Chữ, số, dấu chấm, gạch ngang." def={product?.sku} />
        <Field {...common} name="barcode" label="Mã vạch (không bắt buộc)" inputMode="numeric" def={product?.barcode} />
        <Field {...common} name="baseUnit" label="Đơn vị bán" hint="Ví dụ: lon, chai, gói." def={product?.baseUnit} />
        <Field {...common} name="packSize" label="Số đơn vị mỗi thùng/lốc" type="number" inputMode="numeric" def={product?.packSize ?? 1} />
        <Field {...common} name="priceVnd" label="Giá bán (₫, không bắt buộc)" inputMode="numeric" def={product?.priceVnd} />
        <Field {...common} name="estimatedDailySales" label="Ước lượng bán mỗi ngày" hint="Ước lượng của bạn, có thể để trống." inputMode="decimal" def={product?.estimatedDailySales} />
        <Field {...common} name="leadDays" label="Số ngày nhà cung cấp giao" type="number" inputMode="numeric" def={product?.leadDays ?? 1} />
        <Field {...common} name="safetyStock" label="Tồn kho an toàn" type="number" inputMode="numeric" def={product?.safetyStock ?? 0} />
        <div className="grid grid-cols-2 gap-3">
          <Field {...common} name="minQty" label="Tối thiểu" type="number" inputMode="numeric" def={product?.minQty} />
          <Field {...common} name="maxQty" label="Tối đa" type="number" inputMode="numeric" def={product?.maxQty} />
        </div>
      </div>
      {canEdit && (
        <button type="submit" disabled={pending} className="btn btn-primary disabled:opacity-60">
          {pending ? "Đang lưu…" : product ? "Lưu thay đổi" : "Thêm sản phẩm"}
        </button>
      )}
    </form>
  );
}

type FieldProps = {
  name: string;
  label: string;
  hint?: string;
  type?: string;
  def?: string | number | null;
  inputMode?: "numeric" | "decimal";
  fe: Record<string, boolean>;
  disabled: boolean;
};

function Field({ name, label, hint, type = "text", def, inputMode, fe, disabled }: FieldProps) {
  return (
    <div>
      <label htmlFor={`p-${name}`} className="label">
        {label}
      </label>
      <input
        id={`p-${name}`}
        name={name}
        type={type}
        inputMode={inputMode}
        defaultValue={def ?? ""}
        disabled={disabled}
        aria-invalid={fe[name] || undefined}
        className="input disabled:bg-surface disabled:text-muted"
      />
      {fe[name] ? <p className="field-error">Giá trị chưa hợp lệ.</p> : hint ? <p className="hint">{hint}</p> : null}
    </div>
  );
}
