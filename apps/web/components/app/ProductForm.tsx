"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { apiWrite, fieldErrors, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { errorText } from "@/lib/i18n/vi";
import { useToast } from "@/components/ui/Toast";
import type { ProductDto } from "@/lib/server/services/products";
import { BarcodeScanButton } from "./BarcodeScanButton";

type Props = { storeId: string; product?: ProductDto; canEdit: boolean; onDone?: () => void; stickyActions?: boolean; initialBarcode?: string };

const num = (v: FormDataEntryValue | null) => {
  const s = String(v ?? "").trim();
  return s === "" ? null : Number(s);
};
const str = (v: FormDataEntryValue | null) => {
  const s = String(v ?? "").trim();
  return s === "" ? null : s;
};

export function ProductForm({ storeId, product, canEdit, onDone, stickyActions, initialBarcode }: Props) {
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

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
    const key = idem.keyFor(JSON.stringify(body));
    const res = product
      ? await apiWrite<ProductDto>("PATCH", `/api/v1/stores/${storeId}/products/${product.id}`, body, { key, ifMatch: product.version })
      : await apiWrite<ProductDto>("POST", `/api/v1/stores/${storeId}/products`, body, { key });
    setPending(false);
    if (!res.ok) return setError(res.error);
    idem.reset();
    toast(product ? "Đã lưu thay đổi" : `Đã thêm “${res.data.name}”`);
    if (!product) (e.target as HTMLFormElement).reset();
    router.refresh();
    onDone?.();
  }

  const fe = fieldErrors(error ?? undefined);
  const common = { fe, disabled: !canEdit };
  const stockFieldsFailed = ["estimatedDailySales", "safetyStock", "minQty", "maxQty"].some((k) => fe[k]);

  const stock = (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field {...common} name="estimatedDailySales" label="Ước lượng bán mỗi ngày" hint="Ước lượng của bạn, dùng khi chưa có lịch sử bán." inputMode="decimal" def={product?.estimatedDailySales} />
      <Field {...common} name="safetyStock" label="Tồn kho an toàn" hint="Số lượng nên luôn có sẵn." type="number" inputMode="numeric" def={product?.safetyStock ?? 0} />
      <Field {...common} name="minQty" label="Tối thiểu" type="number" inputMode="numeric" def={product?.minQty} />
      <Field {...common} name="maxQty" label="Tối đa" type="number" inputMode="numeric" def={product?.maxQty} />
    </div>
  );

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-6">
      {error && (
        <p role="alert" className="alert-error">
          {errorText(error.code)}
        </p>
      )}

      <Group title="Thông tin cơ bản">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Field {...common} name="name" label="Tên sản phẩm" def={product?.name} placeholder="Ví dụ: Coca-Cola lon 330ml" />
          </div>
          <Field {...common} name="sku" label="Mã SKU" hint="Chữ, số, dấu chấm, gạch ngang." def={product?.sku} />
          <Field {...common} name="baseUnit" label="Đơn vị bán" hint="Ví dụ: lon, chai, gói." def={product?.baseUnit} />
          <div className="sm:col-span-2">
            <Field
              {...common}
              name="barcode"
              label="Mã vạch (không bắt buộc)"
              inputMode="numeric"
              def={product?.barcode ?? initialBarcode}
              addon={canEdit ? <BarcodeScanButton targetId="p-barcode" /> : undefined}
            />
          </div>
        </div>
      </Group>

      <Group title="Giá bán">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field {...common} name="priceVnd" label="Giá bán (₫, không bắt buộc)" inputMode="numeric" def={product?.priceVnd} placeholder="10.000" />
        </div>
      </Group>

      <Group title="Đóng gói và giao hàng">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field {...common} name="packSize" label="Số đơn vị mỗi thùng/lốc" type="number" inputMode="numeric" def={product?.packSize ?? 1} />
          <Field {...common} name="leadDays" label="Số ngày nhà cung cấp giao" type="number" inputMode="numeric" def={product?.leadDays ?? 1} />
        </div>
        <p className="hint">Nhà cung cấp cụ thể sẽ gắn với sản phẩm khi có mục Nhà cung cấp (M3).</p>
      </Group>

      {product ? (
        <Group title="Tồn kho và nhu cầu">{stock}</Group>
      ) : (
        <details className="group rounded-xl border border-line-soft bg-canvas/60 px-4 py-3" open={stockFieldsFailed || undefined}>
          <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-3 text-[13.5px] font-[600]">
            <span>
              Tồn kho và nhu cầu <span className="font-[450] text-subtle">· không bắt buộc</span>
            </span>
            <ChevronDown size={16} className="text-subtle transition-transform group-open:rotate-180" />
          </summary>
          <div className="pb-2 pt-3">{stock}</div>
        </details>
      )}

      {canEdit && (
        <div
          className={
            stickyActions
              ? "sticky bottom-0 -mx-5 flex justify-end gap-2 border-t border-line-soft bg-white px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3.5 sm:-mx-6 sm:px-6"
              : "flex justify-end border-t border-line-soft pt-5"
          }
        >
          <button type="submit" disabled={pending} className="btn btn-primary w-full sm:w-auto">
            {pending ? "Đang lưu…" : product ? "Lưu thay đổi" : "Thêm sản phẩm"}
          </button>
        </div>
      )}
    </form>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset>
      <legend className="fieldset-title mb-3">{title}</legend>
      {children}
    </fieldset>
  );
}

type FieldProps = {
  name: string;
  label: string;
  hint?: string;
  type?: string;
  def?: string | number | null;
  inputMode?: "numeric" | "decimal";
  placeholder?: string;
  addon?: React.ReactNode;
  fe: Record<string, boolean>;
  disabled: boolean;
};

function Field({ name, label, hint, type = "text", def, inputMode, placeholder, addon, fe, disabled }: FieldProps) {
  const id = `p-${name}`;
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <div className="flex gap-2">
        <input
          id={id}
          name={name}
          type={type}
          inputMode={inputMode}
          defaultValue={def ?? ""}
          placeholder={placeholder}
          disabled={disabled}
          aria-invalid={fe[name] || undefined}
          aria-describedby={hint || fe[name] ? `${id}-help` : undefined}
          className="input"
        />
        {addon}
      </div>
      {fe[name] ? (
        <p id={`${id}-help`} className="field-error">Giá trị chưa hợp lệ.</p>
      ) : hint ? (
        <p id={`${id}-help`} className="hint">{hint}</p>
      ) : null}
    </div>
  );
}
