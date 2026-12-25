"use client";

import { useI18n } from "@/lib/i18n/client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { PencilLine, Search } from "lucide-react";
import { Form } from "@/components/ui/Form";
import { Drawer } from "@/components/ui/Drawer";
import { useToast } from "@/components/ui/Toast";
import { apiWrite, useIdempotencyKey } from "@/lib/client/api";

type P = { id: string; name: string; sku: string; baseUnit: string; onHand: number | null };

/**
 * End-of-day sales without a POS: type how many of each product sold. Blank = not recorded;
 * 0 = sold none. Optionally also takes the units out of stock (SALE movements, all or nothing).
 */
export function DailySalesEntry({ storeId, products, today }: { storeId: string; products: P[]; today: string }) {
  const { t, fmt } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(today);
  const [deduct, setDeduct] = useState(true);
  const [q, setQ] = useState("");
  const [qty, setQty] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const shown = useMemo(() => {
    const k = q.trim().toLowerCase();
    return k ? products.filter((p) => p.name.toLowerCase().includes(k) || p.sku.toLowerCase().includes(k)) : products;
  }, [products, q]);
  const lines = Object.entries(qty)
    .filter(([, v]) => v !== "")
    .map(([productId, v]) => ({ productId, qty: Number(v) }));
  const short = deduct ? lines.filter((l) => { const p = products.find((x) => x.id === l.productId); return p && l.qty > (p.onHand ?? 0); }) : [];

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (lines.length === 0) return setError(t("sales.enterSalesForAtLeastOne"));
    setPending(true);
    setError(null);
    const body = { date, deductStock: deduct, lines };
    const r = await apiWrite<{ recorded: number; movements: number }>("POST", `/api/v1/stores/${storeId}/sales/daily`, body, { key: idem.keyFor(JSON.stringify(body)) });
    setPending(false);
    if (!r.ok) {
      const d = (r.error.details ?? {}) as unknown as { products?: string[]; product?: string };
      if (r.error.code === "DAILY_SALE_EXISTS" && d.products?.length) return setError(`${fmt.error(r.error.code)} (${d.products.join(", ")})`);
      if (r.error.code === "INSUFFICIENT_STOCK" && d.product) return setError(t("sales.notEnoughStockForCountAgain", { product: d.product }));
      return setError(fmt.error(r.error.code));
    }
    idem.reset();
    toast(t("sales.recordedSalesOfProducts", { recorded: r.data.recorded, value: r.data.movements ? t("sales.stockLinesReduced", { movements: r.data.movements }) : "" }));
    setQty({});
    setOpen(false);
    router.refresh();
  }

  return (
    <>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(true)}>
        <PencilLine size={16} />{" "}{t("sales.recordSales")}
      </button>
      <Drawer
        open={open}
        onClose={() => setOpen(false)}
        title={t("common.recordDailySales")}
        description={t("sales.noPosNeededBlankNotRecorded")}
        width="max-w-[520px]"
      >
        <Form onSubmit={submit} className="space-y-4" noValidate>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="ds-date" className="label">{t("sales.date")}</label>
              <input id="ds-date" type="date" className="input" value={date} max={today} onChange={(e) => setDate(e.target.value)} />
            </div>
            <label className="flex min-h-[44px] cursor-pointer items-center gap-2 self-end text-[13px]">
              <input type="checkbox" checked={deduct} onChange={(e) => setDeduct(e.target.checked)} />{" "}{t("sales.reduceStockByWhatWasSold")}
            </label>
          </div>
          <div className="relative">
            <label htmlFor="ds-q" className="sr-only">{t("common.findAProduct")}</label>
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-subtle" />
            <input id="ds-q" className="input pl-9" placeholder={t("common.findAProduct")} value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <ul className="max-h-[50vh] divide-y divide-line-soft overflow-y-auto rounded-lg ring-1 ring-line-soft">
            {shown.map((p) => (
              <li key={p.id} className="flex items-center gap-3 px-3 py-2">
                <label htmlFor={`ds-${p.id}`} className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-[560]">{p.name}</span>
                  <span className="block truncate text-[11.5px] text-muted">
                    <span className="font-mono">{p.sku}</span>{" "}{t("sales.inStock", { value: p.onHand === null ? t("common.none") : `${fmt.qty(p.onHand)} ${fmt.unit(p.baseUnit)}` })}
                  </span>
                </label>
                <input
                  id={`ds-${p.id}`}
                  inputMode="numeric"
                  className="input num h-10 w-20 text-right"
                  placeholder="—"
                  value={qty[p.id] ?? ""}
                  onChange={(e) => setQty((s) => ({ ...s, [p.id]: e.target.value.replace(/[^\d]/g, "") }))}
                />
              </li>
            ))}
            {shown.length === 0 && <li className="px-3 py-6 text-center text-[13px] text-muted">{t("sales.noMatchingProducts")}</li>}
          </ul>
          {short.length > 0 && <p className="hint !text-danger">{t("sales.salesAreHigherThanStockFor", { count: short.length })}</p>}
          {error && <p className="alert-error" role="alert">{error}</p>}
          <button type="submit" className="btn btn-primary w-full" disabled={pending}>
            {pending ? t("common.recording") : t("sales.recordSalesProducts", { count: lines.length })}
          </button>
        </Form>
      </Drawer>
    </>
  );
}
