"use client";

import { useI18n } from "@/lib/i18n/client";
import { useMemo, useState } from "react";
import { useRouter } from "@/lib/client/router";
import { PencilLine, Search } from "lucide-react";
import { Form } from "@/components/ui/Form";
import { Drawer } from "@/components/ui/Drawer";
import { useTruck } from "@/components/app/truck/TruckTrip";
import { apiWrite, useIdempotencyKey } from "@/lib/client/api";

type P = { id: string; name: string; sku: string; baseUnit: string; onHand: number | null; priceMinor: string | null; priceCurrency: string; /** first day today's shelf price is known to have been in force */ priceSince: string };

/**
 * End-of-day sales without a POS: type how many of each product sold. Blank = not recorded;
 * 0 = sold none. The price is kept with the sale; the shelf price is filled in only for days it was already in force.
 * Optionally also takes the units out of stock (SALE movements, all or nothing).
 */
export function DailySalesEntry({ storeId, products, today }: { storeId: string; products: P[]; today: string }) {
  const { t, fmt, currency } = useI18n();
  const router = useRouter();
  const truck = useTruck();
  const idem = useIdempotencyKey();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(today);
  const [deduct, setDeduct] = useState(true);
  const [q, setQ] = useState("");
  const [qty, setQty] = useState<Record<string, string>>({});
  const [price, setPrice] = useState<Record<string, string>>({});
  const [discount, setDiscount] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const shown = useMemo(() => {
    const k = q.trim().toLowerCase();
    return k ? products.filter((p) => p.name.toLowerCase().includes(k) || p.sku.toLowerCase().includes(k)) : products;
  }, [products, q]);
  // a shelf price from before USDC is not filled in: the person types what was charged in USDC
  const inUsdc = (p: P) => p.priceMinor !== null && p.priceCurrency === currency;
  const priceText = (p: P) => price[p.id] ?? (inUsdc(p) && p.priceSince <= date ? fmt.moneyInput(p.priceMinor, currency) : "");
  const lines = products.flatMap((p) => {
    const q = qty[p.id];
    if (!q) return [];
    const parse = (text: string) => (text.trim() ? fmt.parseMoney(text, currency) : undefined);
    return [{ p, productId: p.id, qty: Number(q), currency, unit: parse(priceText(p)), off: parse(discount[p.id] ?? "") }];
  });
  const noPrice = lines.filter((l) => l.qty > 0 && l.unit === undefined).length;
  const short = deduct ? lines.filter((l) => { const p = products.find((x) => x.id === l.productId); return p && l.qty > (p.onHand ?? 0); }) : [];

  async function send() {
    if (lines.length === 0) return setError(t("sales.enterSalesForAtLeastOne"));
    const unclear = lines.find((l) => l.unit === null || l.off === null);
    if (unclear) return setError(`${unclear.p.name}: ${t("region.amountUnclear")}`);
    const wrong = lines.find((l) => l.off && (l.unit === undefined || BigInt(l.off) > BigInt(l.unit!) * BigInt(l.qty)));
    if (wrong) return setError(`${wrong.p.name}: ${t("sales.discountTooBig")}`);
    setPending(true);
    setError(null);
    truck.go({ title: t("truck.salesMaking"), text: t("truck.items", { n: lines.length }), code: fmt.day(date) });
    const body = { date, deductStock: deduct, lines: lines.map((l) => ({ productId: l.productId, qty: l.qty, ...(l.unit ? { unitPriceMinor: l.unit, currency: l.currency, ...(l.off ? { discountMinor: l.off } : {}) } : { unitPriceMinor: null }) })) };
    const r = await apiWrite<{ recorded: number; movements: number }>("POST", `/api/v1/stores/${storeId}/sales/daily`, body, { key: idem.keyFor(JSON.stringify(body)) });
    setPending(false);
    if (!r.ok) {
      const d = (r.error.details ?? {}) as unknown as { products?: string[]; product?: string };
      const why = r.error.code === "DAILY_SALE_EXISTS" && d.products?.length ? `${fmt.error(r.error.code)} (${d.products.join(", ")})`
        : r.error.code === "INSUFFICIENT_STOCK" && d.product ? t("sales.notEnoughStockForCountAgain", { product: d.product })
        : fmt.error(r.error.code);
      truck.brake({ code: r.error.code, text: why, retry: () => void send() });
      return setError(why);
    }
    idem.reset();
    truck.arrive({ title: t("truck.salesDone"), text: t("sales.recordedSalesOfProducts", { recorded: r.data.recorded, value: r.data.movements ? t("sales.stockLinesReduced", { movements: r.data.movements }) : "" }), code: fmt.day(date) });
    setQty({});
    setPrice({});
    setDiscount({});
    setOpen(false);
    router.refresh();
  }

  return (
    <>
      <button type="button" className="btn btn-primary btn-sm" onClick={() => setOpen(true)}>
        <PencilLine size={16} />{" "}{t("sales.recordSales")}
      </button>
      <Drawer
        open={open}
        onClose={() => setOpen(false)}
        title={t("common.recordDailySales")}
        description={t("sales.noPosNeededBlankNotRecorded")}
        width="max-w-[520px]"
      >
        <Form onSubmit={(e) => { e.preventDefault(); void send(); }} className="space-y-4" noValidate>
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
              <li key={p.id} className="px-3 py-2">
               <div className="flex items-center gap-3">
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
               </div>
               {Number(qty[p.id] ?? 0) > 0 && (
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <label className="text-[11.5px] text-muted">
                    {t("sales.priceEach", { currency })}
                    <input inputMode="decimal" className="input num mt-1 h-10 text-right" placeholder={t("sales.notKnown")} value={priceText(p)} onChange={(e) => setPrice((s) => ({ ...s, [p.id]: e.target.value }))} />
                  </label>
                  <label className="text-[11.5px] text-muted">
                    {t("sales.totalDiscount")}
                    <input inputMode="decimal" className="input num mt-1 h-10 text-right" placeholder="0" value={discount[p.id] ?? ""} onChange={(e) => setDiscount((s) => ({ ...s, [p.id]: e.target.value }))} />
                  </label>
                </div>
               )}
              </li>
            ))}
            {shown.length === 0 && <li className="px-3 py-6 text-center text-[13px] text-muted">{t("sales.noMatchingProducts")}</li>}
          </ul>
          {short.length > 0 && <p className="hint !text-danger">{t("sales.salesAreHigherThanStockFor", { count: short.length })}</p>}
          {noPrice > 0 && <p className="hint">{t("sales.linesWithoutPrice", { n: noPrice })}</p>}
          {error && <p className="alert-error" role="alert">{error}</p>}
          <button type="submit" className="btn btn-primary w-full" disabled={pending}>
            {pending ? t("common.recording") : t("sales.recordSalesProducts", { count: lines.length })}
          </button>
        </Form>
      </Drawer>
    </>
  );
}
