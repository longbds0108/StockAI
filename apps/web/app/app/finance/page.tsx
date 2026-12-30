import { getI18n, pageTitle } from "@/lib/i18n/server";
import Link from "@/components/ui/Link";
import { AlertTriangle, Banknote, Boxes, ChartColumn, CheckCircle2, Coins, PackageX, Percent, ShoppingCart, TrendingUp } from "lucide-react";
import { BudgetCard } from "@/components/app/finance/BudgetCard";
import { FillPriceButton, RefundButton, SetCostButton, SyncCostsButton } from "@/components/app/finance/FinanceForms";
import { mainAndRest, moneyList, percent } from "@/components/app/finance/MoneyText";
import { RevenueTrend } from "@/components/app/finance/RevenueTrend";
import { trendDays } from "@/components/app/finance/trend-days";
import { EmptyState } from "@/components/ui/EmptyState";
import { MetricCard } from "@/components/ui/MetricCard";
import { PageHeader } from "@/components/ui/PageHeader";
import { getAppContext } from "@/lib/server/active-store";
import { hasPermission, requireStoreAccess, type StoreAccess } from "@/lib/server/permissions/access";
import { inventoryValuation, missingAmounts, PERIODS, purchasesSummary, resolvePeriod, restockingCost, revenueSummary, type Period, type RevenueSummary } from "@/lib/server/services/finance";
import type { I18n } from "@/lib/i18n/core";
import { COST_GAP_LABEL } from "@/lib/i18n/labels";
import { Glide } from "@/components/ui/Glide";

export const generateMetadata = pageTitle("finance.pageTitle");

const TABS = [
  { key: "revenue", label: "finance.revenueAndProfit" },
  { key: "stock", label: "dashboard.stockValue" },
  { key: "missing", label: "finance.missingData" },
  { key: "budget", label: "budget.title" },
] as const;
type Tab = (typeof TABS)[number]["key"];
const PERIOD_LABEL: Record<(typeof PERIODS)[number], string> = { today: "finance.today", "7d": "finance.last7Days", "30d": "finance.last30Days", month: "finance.thisMonth" };
type Search = { tab?: string; period?: string; from?: string; to?: string };

export default async function FinancePage({ searchParams }: { searchParams: Promise<Search> }) {
  const { t, fmt } = await getI18n();
  const sp = await searchParams;
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "store.read");
  if (!hasPermission(access, "finance.read")) {
    return (
      <>
        <PageHeader title={t("finance.finance")} />
        <div className="app-card"><EmptyState icon={Banknote} title={t("finance.notForYourRole")}>{t("finance.askTheOwner")}</EmptyState></div>
      </>
    );
  }
  const tab: Tab = TABS.find((x) => x.key === sp.tab)?.key ?? "revenue";
  let period: Period;
  let badPeriod = false;
  try {
    period = resolvePeriod(sp, store.timezone);
  } catch {
    badPeriod = true;
    period = resolvePeriod({}, store.timezone);
  }
  const custom = Boolean(sp.from && sp.to) && !badPeriod;
  const named = custom ? null : (PERIODS.find((p) => p === sp.period) ?? "30d");
  const query = custom ? `from=${period.from}&to=${period.to}` : `period=${named}`;

  return (
    <>
      <PageHeader title={t("finance.finance")} subtitle={t("finance.subtitle")} />
      <Glide aria-label={t("finance.sections")} className="segmented -mx-1 mb-5 max-w-full overflow-x-auto">
        {TABS.map((x) => (
          <Link key={x.key} href={`/app/finance?tab=${x.key}&${query}`} aria-current={x.key === tab ? "page" : undefined}>{t(x.label)}</Link>
        ))}
      </Glide>
      <div className={`mb-5 flex-col gap-3 lg:flex-row lg:items-center ${tab === "budget" ? "hidden" : "flex"}`}>
        <Glide aria-label={t("finance.period")} className="segmented max-w-full self-start overflow-x-auto">
          {PERIODS.map((p) => (
            <Link key={p} href={`/app/finance?tab=${tab}&period=${p}`} aria-current={named === p ? "page" : undefined}>{t(PERIOD_LABEL[p])}</Link>
          ))}
        </Glide>
        <form action="/app/finance" className="flex items-center gap-2" aria-label={t("finance.customPeriod")}>
          <input type="hidden" name="tab" value={tab} />
          <input type="date" name="from" required aria-label={t("finance.from")} defaultValue={period.from} className="input !h-9 min-w-0 flex-1 !px-2 lg:!w-[150px] lg:flex-none" />
          <span className="text-subtle">–</span>
          <input type="date" name="to" required aria-label={t("finance.to")} defaultValue={period.to} className="input !h-9 min-w-0 flex-1 !px-2 lg:!w-[150px] lg:flex-none" />
          <button type="submit" className="btn btn-ghost btn-sm shrink-0">{t("finance.show")}</button>
        </form>
        <p className="hidden text-[12.5px] text-muted lg:ml-auto lg:block">{fmt.day(period.from)} – {fmt.day(period.to)}</p>
      </div>
      {badPeriod && <p className="alert-error mb-5" role="alert">{t("finance.periodInvalid")}</p>}
      {tab === "revenue" && <RevenueTab access={access} period={period} query={query} />}
      {tab === "stock" && <StockTab access={access} period={period} />}
      {tab === "missing" && <MissingTab access={access} period={period} />}
      {tab === "budget" && <div className="max-w-2xl"><BudgetCard access={access} /></div>}
    </>
  );
}

/** What is missing, in plain words. Nothing is shown when the figures are complete. */
function gaps(t: I18n["t"], q: RevenueSummary["quality"]): string[] {
  return [
    q.linesWithoutPrice > 0 && t("finance.gapNoPrice", { n: q.linesWithoutPrice }),
    q.returnsWithoutAmount > 0 && t("finance.gapNoRefund", { n: q.returnsWithoutAmount }),
    q.stockOnlySales > 0 && t("finance.gapStockOnly", { n: q.stockOnlySales }),
    q.linesWithoutCost > 0 && t("finance.gapNoCost", { n: q.linesWithoutCost }),
    q.linesInOtherCurrency > 0 && t("finance.gapOtherCurrency", { n: q.linesInOtherCurrency }),
  ].filter((x): x is string => Boolean(x));
}

async function RevenueTab({ access, period, query }: { access: StoreAccess; period: Period; query: string }) {
  const { t, fmt } = await getI18n();
  const r = await revenueSummary(access, period);
  if (r.quality.status === "NO_DATA") {
    return (
      <div className="app-card">
        <EmptyState icon={ChartColumn} title={t("finance.noSalesInPeriod")} action={<Link href="/app/sales" className="btn btn-primary btn-sm">{t("dashboard.recordDailySales")}</Link>}>
          {t("finance.noSalesInPeriodNote")}
        </EmptyState>
      </div>
    );
  }
  const problems = gaps(t, r.quality);
  const main = r.totals[0];
  const { value, rest } = mainAndRest(fmt, r.totals.map((x) => ({ currency: x.currency, minor: x.revenueMinor })));
  const incomplete = r.quality.status === "INCOMPLETE";
  const profitNote = main?.grossProfitMinor == null ? t("finance.notEnoughData") : t("finance.revenueMinusCost");
  const less = main ? [
    main.discountMinor !== "0" && t("finance.discounts", { amount: fmt.money(main.discountMinor, main.currency) }),
    main.refundMinor !== "0" && t("finance.refunds", { amount: fmt.money(main.refundMinor, main.currency) }),
  ].filter(Boolean).join(" · ") : "";
  return (
    <>
      {r.isSynthetic && <p className="mb-4"><span className="badge badge-warning">DEMO</span></p>}
      <section aria-label={t("finance.revenueAndProfit")} className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MetricCard icon={TrendingUp} label={t("finance.revenue")} value={value} muted={!main} note={<>{incomplete && <Incomplete t={t} />}{[rest, less].filter(Boolean).join(" · ") || t("finance.notMoneyReceived")}</>} />
        <MetricCard icon={Coins} label={t("finance.cogs")} value={main?.cogsMinor == null ? "—" : fmt.money(main.cogsMinor, main.currency)} muted={main?.cogsMinor == null} note={main?.cogsMinor == null ? t("finance.notEnoughData") : t("finance.costWhenSold")} />
        <MetricCard icon={Banknote} label={t("finance.grossProfit")} value={main?.grossProfitMinor == null ? "—" : fmt.money(main.grossProfitMinor, main.currency)} muted={main?.grossProfitMinor == null} note={profitNote} />
        <MetricCard icon={Percent} label={t("finance.grossMargin")} value={percent(fmt, main?.marginBps ?? null)} muted={main?.marginBps == null} note={main?.marginBps == null ? t("finance.notEnoughData") : t("finance.notNetProfit")} />
      </section>
      {problems.length > 0 && (
        <section className="app-card mb-5 p-4 sm:p-5" aria-label={t("finance.whatIsMissing")}>
          <h2 className="card-title flex items-center gap-2"><AlertTriangle size={16} className="text-warning-ink" /> {incomplete ? t("finance.revenueIncomplete") : t("finance.profitIncomplete")}</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-[13px] text-body">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
          <Link href={`/app/finance?tab=missing&${query}`} className="btn btn-ghost btn-sm mt-3">{t("finance.fillInWhatIsMissing")}</Link>
        </section>
      )}
      <section className="app-card mb-5">
        <div className="card-head">
          <h2 className="card-title">{t("finance.revenueTrend")}{main ? ` · ${main.currency}` : ""}</h2>
          <span className="text-[12px] text-muted">{t("finance.daysRecorded", { n: r.quality.daysRecorded, all: r.quality.daysInPeriod })}</span>
        </div>
        <div className="p-4 sm:p-5">
          {main && r.trend.some((d) => d.currency === main.currency)
            ? <RevenueTrend currency={main.currency} days={trendDays(r.trend, period, main.currency)} />
            : <p className="py-8 text-center text-[13px] text-muted">{t("finance.noAmountsYet")}</p>}
        </div>
      </section>
      <section className="app-card overflow-hidden">
        <div className="card-head"><h2 className="card-title">{t("finance.byProduct")}</h2></div>
        {r.products.length === 0 ? <p className="px-5 py-8 text-center text-[13px] text-muted">{t("finance.noAmountsYet")}</p> : (
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead><tr><th>{t("finance.product")}</th><th className="is-num">{t("finance.netUnits")}</th><th className="is-num">{t("finance.revenue")}</th><th className="is-num">{t("finance.cogs")}</th><th className="is-num">{t("finance.grossProfit")}</th><th className="is-num">{t("finance.grossMargin")}</th></tr></thead>
              <tbody>
                {r.products.map((p) => (
                  <tr key={`${p.productId}-${p.currency}`}>
                    <td className="min-w-[160px]"><Link href={`/app/inventory/${p.productId}`} className="font-[560] hover:underline">{p.name}</Link> <span className="font-mono text-[11.5px] text-subtle">{p.sku}</span></td>
                    <td className="is-num whitespace-nowrap">{fmt.qty(p.qty)} <span className="text-[11.5px] text-muted">{fmt.unit(p.baseUnit)}</span></td>
                    <td className="is-num whitespace-nowrap font-[600]">{fmt.money(p.revenueMinor, p.currency)}</td>
                    <td className="is-num whitespace-nowrap">{fmt.money(p.cogsMinor, p.currency)}</td>
                    <td className="is-num whitespace-nowrap">{fmt.money(p.grossProfitMinor, p.currency)}</td>
                    <td className="is-num whitespace-nowrap">{percent(fmt, p.marginBps)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

const Incomplete = ({ t }: { t: I18n["t"] }) => <span className="badge badge-warning mr-1.5">{t("finance.incomplete")}</span>;

async function StockTab({ access, period }: { access: StoreAccess; period: Period }) {
  const { t, fmt } = await getI18n();
  const [v, bought, restock] = await Promise.all([inventoryValuation(access), purchasesSummary(access, period), restockingCost(access)]);
  const total = mainAndRest(fmt, v.totals);
  const canManage = hasPermission(access, "finance.manage");
  const risk = (g: typeof v.deadStock) => {
    if (g.status === "NO_DATA") return { value: "—", muted: true, note: t("finance.needsForecast") };
    const x = mainAndRest(fmt, g.totals);
    const zero = g.products === 0;
    return { value: zero ? fmt.money("0", v.currency) : x.value, muted: !zero && g.totals.length === 0, note: <>{g.status === "INCOMPLETE" && <Incomplete t={t} />}{[x.rest, t("finance.nProducts", { n: g.products })].filter(Boolean).join(" · ")}</> };
  };
  const purchases = mainAndRest(fmt, bought.totals);
  return (
    <>
      {v.isSynthetic && <p className="mb-4"><span className="badge badge-warning">DEMO</span></p>}
      <section aria-label={t("dashboard.stockValue")} className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MetricCard icon={Boxes} label={t("dashboard.stockValue")} value={total.value} muted={!v.totals.length} note={<>{v.quality.status === "INCOMPLETE" && <Incomplete t={t} />}{total.rest || (v.quality.status === "NO_DATA" ? t("finance.noStock") : t("finance.atAverageCost"))}</>} />
        <MetricCard icon={PackageX} label={t("finance.deadStockValue")} {...risk(v.deadStock)} />
        <MetricCard icon={AlertTriangle} label={t("finance.overstockValue")} {...risk(v.overstock)} />
        <MetricCard icon={ShoppingCart} label={t("finance.purchasesInPeriod")} value={purchases.value} muted={!bought.totals.length} note={<>{bought.quality.status === "INCOMPLETE" && <Incomplete t={t} />}{purchases.rest || t("finance.nReceipts", { n: bought.quality.receipts })}</>} />
      </section>
      {restock.quality.products > 0 && (
        <p className="alert-info mb-5">
          <span>{t("finance.restocking", { n: restock.quality.products, amount: moneyList(fmt, restock.totals) || "—" })}{restock.quality.productsWithoutCost > 0 ? ` ${t("finance.restockingMissing", { n: restock.quality.productsWithoutCost })}` : ""}</span>
        </p>
      )}
      {v.quality.productsWithoutCost > 0 && (
        <section className="app-card mb-5 overflow-hidden">
          <div className="card-head flex-wrap">
            <h2 className="card-title flex items-center gap-2"><AlertTriangle size={16} className="text-warning-ink" /> {t("finance.productsWithoutCost", { n: v.quality.productsWithoutCost })}</h2>
            {canManage && v.quality.productsToSync > 0 && <SyncCostsButton storeId={access.storeId} />}
          </div>
          <p className="px-5 pt-3 text-[12.5px] text-muted">{t("finance.withoutCostNote")}</p>
          <ul className="divide-y divide-line-soft">
            {v.missing.map((p) => (
              <li key={p.productId} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
                <div className="min-w-0 flex-1">
                  <Link href={`/app/inventory/${p.productId}`} className="block truncate text-[13.5px] font-[560] hover:underline">{p.name}</Link>
                  <p className="text-[12px] text-muted"><span className="font-mono">{p.sku}</span> · {fmt.qty(p.onHand)} {fmt.unit(p.baseUnit)} · {t(COST_GAP_LABEL[p.gap ?? "COST_MISSING"])}</p>
                </div>
                {canManage && <SetCostButton storeId={access.storeId} product={p} />}
              </li>
            ))}
          </ul>
          {v.quality.productsWithoutCost > v.missing.length && <p className="border-t border-line-soft px-5 py-3 text-[12.5px] text-muted">{t("finance.showingFirst", { n: v.missing.length })}</p>}
        </section>
      )}
      <section className="app-card overflow-hidden">
        <div className="card-head"><h2 className="card-title">{t("finance.byProduct")}</h2></div>
        {v.products.length === 0 ? (
          <EmptyState icon={Boxes} title={t("finance.noValuedStock")} compact>{t("finance.noValuedStockNote")}</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead><tr><th>{t("finance.product")}</th><th className="is-num">{t("common.currentStock")}</th><th className="is-num">{t("finance.averageCost")}</th><th className="is-num">{t("dashboard.stockValue")}</th></tr></thead>
              <tbody>
                {v.products.map((p) => (
                  <tr key={p.productId}>
                    <td className="min-w-[160px]"><Link href={`/app/inventory/${p.productId}#cost`} className="font-[560] hover:underline">{p.name}</Link> <span className="font-mono text-[11.5px] text-subtle">{p.sku}</span></td>
                    <td className="is-num whitespace-nowrap">{fmt.qty(p.onHand)} <span className="text-[11.5px] text-muted">{fmt.unit(p.baseUnit)}</span></td>
                    <td className="is-num whitespace-nowrap">{fmt.money(p.averageMinor, p.currency!)}</td>
                    <td className="is-num whitespace-nowrap font-[600]">{fmt.money(p.valueMinor, p.currency!)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {v.quality.products - v.quality.productsWithoutCost > v.products.length && <p className="border-t border-line-soft px-5 py-3 text-[12.5px] text-muted">{t("finance.showingFirst", { n: v.products.length })}</p>}
      </section>
    </>
  );
}

async function MissingTab({ access, period }: { access: StoreAccess; period: Period }) {
  const { t, fmt } = await getI18n();
  const [open, r] = await Promise.all([missingAmounts(access, period, 200), revenueSummary(access, period, { products: 0 })]);
  const canManage = hasPermission(access, "finance.manage");
  // one row per product: a price usually holds for many days
  const byProduct = new Map<string, { productId: string; name: string; sku: string; baseUnit: string; days: number; units: number; from: string; to: string }>();
  for (const s of open.sales) {
    const x = byProduct.get(s.productId) ?? { ...s, days: 0, units: 0, from: s.date, to: s.date };
    byProduct.set(s.productId, { ...x, days: x.days + 1, units: x.units + s.qty, from: s.date < x.from ? s.date : x.from, to: s.date > x.to ? s.date : x.to });
  }
  const others = gaps(t, { ...r.quality, linesWithoutPrice: 0, returnsWithoutAmount: 0 });
  if (open.sales.length + open.returns.length === 0 && others.length === 0) {
    return <div className="app-card"><EmptyState icon={CheckCircle2} title={t("finance.nothingMissing")}>{t("finance.nothingMissingNote")}</EmptyState></div>;
  }
  return (
    <div className="space-y-5">
      {byProduct.size > 0 && (
        <section className="app-card overflow-hidden">
          <div className="card-head"><h2 className="card-title">{t("finance.salesWithoutPrice", { n: r.quality.linesWithoutPrice })}</h2></div>
          <p className="px-5 pt-3 text-[12.5px] text-muted">{t("finance.salesWithoutPriceNote")}</p>
          <ul className="divide-y divide-line-soft">
            {[...byProduct.values()].map((p) => (
              <li key={p.productId} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13.5px] font-[560]">{p.name}</p>
                  <p className="text-[12px] text-muted"><span className="font-mono">{p.sku}</span> · {fmt.qty(p.units)} {fmt.unit(p.baseUnit)} · {t("finance.nDays", { n: p.days })} · {fmt.day(p.from)}{p.to !== p.from ? ` – ${fmt.day(p.to)}` : ""}</p>
                </div>
                {canManage && <FillPriceButton storeId={access.storeId} product={p} from={p.from} to={p.to} />}
              </li>
            ))}
          </ul>
          {r.quality.linesWithoutPrice > open.sales.length && <p className="border-t border-line-soft px-5 py-3 text-[12.5px] text-muted">{t("finance.showingFirst", { n: open.sales.length })}</p>}
        </section>
      )}
      {open.returns.length > 0 && (
        <section className="app-card overflow-hidden">
          <div className="card-head"><h2 className="card-title">{t("finance.returnsWithoutAmount", { n: r.quality.returnsWithoutAmount })}</h2></div>
          <ul className="divide-y divide-line-soft">
            {open.returns.map((x) => (
              <li key={x.movementId} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13.5px] font-[560]">{x.name}</p>
                  <p className="text-[12px] text-muted">{fmt.day(x.date)} · {fmt.qty(x.qty)} {fmt.unit(x.baseUnit)}</p>
                </div>
                {canManage && <RefundButton storeId={access.storeId} movementId={x.movementId} label={`${x.name} · ${fmt.qty(x.qty)} ${fmt.unit(x.baseUnit)} · ${fmt.day(x.date)}`} />}
              </li>
            ))}
          </ul>
        </section>
      )}
      {others.length > 0 && (
        <section className="app-card p-5">
          <h2 className="card-title">{t("finance.alsoMissing")}</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-[13px] text-body">{others.map((x) => <li key={x}>{x}</li>)}</ul>
          <p className="hint">{t("finance.alsoMissingNote")}</p>
        </section>
      )}
    </div>
  );
}
