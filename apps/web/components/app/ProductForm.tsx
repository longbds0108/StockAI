"use client";

import { useI18n } from "@/lib/i18n/client";
import { useState } from "react";
import { useRouter } from "@/lib/client/router";
import { ChevronDown } from "lucide-react";
import { suggestedUnits } from "@stockai/shared";
import { apiWrite, fieldErrors, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { Form } from "@/components/ui/Form";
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

/** A code made from the name, for shops that have none. The same name gives the same code, so a repeated press cannot add a second product. */
const codeFrom = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[\u0111\u0110]/g, "D").toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32);

export function ProductForm({ storeId, product, canEdit, onDone, stickyActions, initialBarcode }: Props) {
  const { t, fmt, language, unitSystem, currency } = useI18n();
  /** a price recorded before USDC: shown as it is and kept until a new one is typed */
  const oldPrice = product?.priceMinor && product.priceCurrency !== currency ? fmt.money(product.priceMinor, product.priceCurrency) : null;
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const priceText = str(f.get("priceMinor"));
    const priceMinor = priceText === null ? null : fmt.parseMoney(priceText, currency);
    if (priceText !== null && priceMinor === null) return setError({ code: "VALIDATION_FAILED", message: "", details: [{ path: "priceMinor", message: "" }] });
    const name = String(f.get("name") ?? "").trim();
    const body = {
      sku: String(f.get("sku") ?? "").trim() || (product ? "" : codeFrom(name)),
      name,
      barcode: str(f.get("barcode")),
      baseUnit: String(f.get("baseUnit") ?? "").trim(),
      packSize: num(f.get("packSize")) ?? 1,
      estimatedDailySales: str(f.get("estimatedDailySales")),
      safetyStock: num(f.get("safetyStock")) ?? 0,
      leadDays: num(f.get("leadDays")) ?? 1,
      minQty: num(f.get("minQty")),
      maxQty: num(f.get("maxQty")),
      ...(priceMinor === null && oldPrice ? {} : { priceMinor }),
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
    toast(product ? t("common.changesSaved") : t("common.added3", { name: res.data.name }));
    if (!product) (e.target as HTMLFormElement).reset();
    router.refresh();
    onDone?.();
  }

  const fe = fieldErrors(error ?? undefined);
  const common = { fe, disabled: !canEdit };
  const stockFieldsFailed = ["estimatedDailySales", "safetyStock", "minQty", "maxQty"].some((k) => fe[k]);

  const stock = (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field {...common} name="estimatedDailySales" label={t("common.estimatedDailySales")} hint={t("common.yourOwnEstimateUsedWhileThere")} inputMode="decimal" def={product?.estimatedDailySales} />
      <Field {...common} name="safetyStock" label={t("common.safetyStock2")} hint={t("common.theQuantityYouAlwaysWantOn")} type="number" inputMode="numeric" def={product?.safetyStock ?? 0} />
      <Field {...common} name="minQty" label={t("common.minimum")} type="number" inputMode="numeric" def={product?.minQty} />
      <Field {...common} name="maxQty" label={t("common.maximum")} type="number" inputMode="numeric" def={product?.maxQty} />
    </div>
  );

  return (
    <Form onSubmit={onSubmit} noValidate className="space-y-6">
      {error && (
        <p role="alert" className="alert-error">
          {fmt.error(error.code)}
        </p>
      )}

      <Group title={t("common.basicDetails")}>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Field {...common} name="name" label={t("common.productName")} def={product?.name} placeholder={t("common.exampleCocaColaCan330ml")} />
          </div>
          <Field {...common} name="sku" label={t("common.sku")} hint={t(product ? "common.lettersDigitsDotsDashes" : "product.codeHint")} def={product?.sku} />
          <Field {...common} name="baseUnit" label={t("common.sellingUnit")} hint={t("common.exampleCanBottlePack")} def={product?.baseUnit} list="p-units" />
          <datalist id="p-units">
            {suggestedUnits(language, unitSystem).map((u) => (
              <option key={u} value={u} />
            ))}
          </datalist>
          <div className="sm:col-span-2">
            <Field
              {...common}
              name="barcode"
              label={t("common.barcodeOptional")}
              inputMode="numeric"
              def={product?.barcode ?? initialBarcode}
              addon={canEdit ? <BarcodeScanButton targetId="p-barcode" /> : undefined}
            />
          </div>
        </div>
      </Group>

      <Group title={t("common.sellingPrice")}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field {...common} name="priceMinor" label={t("common.sellingPriceOptional", { currency })} inputMode="decimal" def={product?.priceMinor && !oldPrice ? fmt.moneyInput(product.priceMinor, currency) : ""} placeholder={fmt.number(1.5)} />
          {oldPrice && <p className="hint self-end">{t("region.oldPrice", { price: oldPrice })}</p>}
        </div>
      </Group>

      <Group title={t("common.packagingAndDelivery")}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field {...common} name="packSize" label={t("common.unitsPerCartonPack")} type="number" inputMode="numeric" def={product?.packSize ?? 1} />
          <Field {...common} name="leadDays" label={t("common.supplierDeliveryDays")} type="number" inputMode="numeric" def={product?.leadDays ?? 1} />
        </div>
        <p className="hint">{t("common.aSpecificSupplierIsLinkedTo")}</p>
      </Group>

      {product ? (
        <Group title={t("common.stockAndDemand")}>{stock}</Group>
      ) : (
        <details className="group rounded-xl border border-line-soft bg-canvas/60 px-4 py-3" open={stockFieldsFailed || undefined}>
          <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-3 text-[13.5px] font-[600]">
            <span>
              {t("common.stockAndDemand")}{" "}<span className="font-[450] text-subtle">{t("common.optional")}</span>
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
            {pending ? t("common.saving") : product ? t("common.saveChanges") : t("common.addProduct")}
          </button>
        </div>
      )}
    </Form>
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
  list?: string;
  addon?: React.ReactNode;
  fe: Record<string, boolean>;
  disabled: boolean;
};

function Field({ name, label, hint, type = "text", def, inputMode, placeholder, list, addon, fe, disabled }: FieldProps) {
  const { t } = useI18n();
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
          list={list}
          disabled={disabled}
          aria-invalid={fe[name] || undefined}
          aria-describedby={hint || fe[name] ? `${id}-help` : undefined}
          className="input"
        />
        {addon}
      </div>
      {fe[name] ? (
        <p id={`${id}-help`} className="field-error">{t("common.thisValueIsNotValid")}</p>
      ) : hint ? (
        <p id={`${id}-help`} className="hint">{hint}</p>
      ) : null}
    </div>
  );
}
