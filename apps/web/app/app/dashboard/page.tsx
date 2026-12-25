import { getI18n, pageTitle } from "@/lib/i18n/server";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  Boxes,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  FileSpreadsheet,
  LineChart,
  PackageMinus,
  PackagePlus,
  PackageX,
  Percent,
  ScanLine,
  Sparkles,
  TrendingUp,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { BudgetCard } from "@/components/app/finance/BudgetCard";
import { mainAndRest, percent } from "@/components/app/finance/MoneyText";
import { RevenueTrend } from "@/components/app/finance/RevenueTrend";
import { trendDays } from "@/components/app/finance/trend-days";
import { StockCheckNotice } from "@/components/app/inventory/StockCheckNotice";
import { MetricCard } from "@/components/ui/MetricCard";
import { PageHeader } from "@/components/ui/PageHeader";
import { getAppContext } from "@/lib/server/active-store";
import { getDb } from "@/lib/server/db";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { inventoryValuation, purchasesSummary, resolvePeriod, revenueSummary } from "@/lib/server/services/finance";
import { getForecastOverview } from "@/lib/server/services/forecast";
import { getStockCheck } from "@/lib/server/services/inventory";
import { getOwnerWallet } from "@/lib/server/services/owner-wallet";
import { CATEGORY_LABEL } from "@/lib/i18n/labels";

export const generateMetadata = pageTitle("dashboard.overviewPageTitle");

export default async function DashboardPage() {
  const { t, fmt } = await getI18n();
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "store.read");
  const db = getDb();
  const [active, inactive, members, withEstimate, salesDays, documents, openOrders, waitingOrders, quotes] = await Promise.all([
    db.product.count({ where: { storeId: access.storeId, active: true } }),
    db.product.count({ where: { storeId: access.storeId, active: false } }),
    db.membership.count({ where: { storeId: access.storeId, active: true } }),
    db.product.count({ where: { storeId: access.storeId, active: true, estimatedDailySales: { not: null } } }),
    db.dailySale.count({ where: { storeId: access.storeId } }),
    db.document.count({ where: { storeId: access.storeId, status: "CONFIRMED" } }),
    db.purchaseOrder.count({ where: { storeId: access.storeId, status: { in: ["PENDING_APPROVAL", "APPROVED", "SUPPLIER_CONFIRMED", "AWAITING_DELIVERY", "PARTIALLY_RECEIVED", "NEEDS_REVIEW"] } } }),
    db.purchaseOrder.count({ where: { storeId: access.storeId, status: "PENDING_APPROVAL" } }),
    db.quote.count({ where: { storeId: access.storeId } }),
  ]);
  const period = resolvePeriod({ period: "30d" }, store.timezone);
  const finance = hasPermission(access, "finance.read")
    ? await Promise.all([revenueSummary(access, period, { products: 0 }), inventoryValuation(access, { products: 0, missing: 0 }), purchasesSummary(access, period)]).then(([sales, stock, bought]) => ({ sales, stock, bought }))
    : null;
  const forecast = hasPermission(access, "forecast.read") ? await getForecastOverview(access) : null;
  const fc = forecast && forecast.run && forecast.aggregates ? {
    asOf: forecast.run.asOf,
    reorder: forecast.aggregates.orderRecommended,
    overstock: forecast.aggregates.byRisk.OVERSTOCK ?? 0,
    dead: forecast.aggregates.byRisk.DEAD_STOCK ?? 0,
  } : null;
  const [stock] = await db.$queryRaw<{ counted: number; low: number; unknown: number }[]>`
    SELECT COUNT(b.product_id)::int AS counted,
           COUNT(*) FILTER (WHERE b.on_hand <= p.safety_stock)::int AS low,
           COUNT(*) FILTER (WHERE b.product_id IS NULL)::int AS unknown
      FROM products p LEFT JOIN inventory_balances b ON b.product_id = p.id AND b.store_id = p.store_id
     WHERE p.store_id = ${access.storeId}::uuid AND p.active`;
  const stockCheck = hasPermission(access, "inventory.correct") ? await getStockCheck(access) : null;
  const counted = stock?.counted ?? 0;
  const canCreate = hasPermission(access, "product.create");
  const arcOwner = store.mode === "ARC_TESTNET" && hasPermission(access, "treasury.manage");
  const ownerWallet = arcOwner ? await getOwnerWallet(access) : null;

  const steps: { done: boolean; label: string; note: string; href?: string }[] = [
    { done: true, label: t("common.createAStore"), note: t(CATEGORY_LABEL[store.category as keyof typeof CATEGORY_LABEL]) },
    { done: active >= 1, label: t("dashboard.addYourBestSellingProducts"), note: t("dashboard.20SuggestedProducts", { active }), href: "/app/products" },
    {
      done: active > 0 && withEstimate === active,
      label: t("dashboard.enterEstimatedDailySales"),
      note: active ? t("dashboard.productsHaveAnEstimate", { withEstimate, active }) : t("dashboard.addProductsFirst"),
      href: active ? "/app/products" : undefined,
    },
    ...(arcOwner
      ? [{ done: Boolean(ownerWallet), label: t("dashboard.createAnArcTestnetWalletCircle"), note: ownerWallet ? t("dashboard.theOwnerWalletIsReady") : t("dashboard.usesAPasskeyAndSendsNo"), href: "/app/treasury" }]
      : []),
    {
      done: active > 0 && counted === active,
      label: t("dashboard.enterOpeningStockAndDoA"),
      note: active ? t("dashboard.productsHaveAStockFigure", { counted, active }) : t("dashboard.addProductsFirst"),
      href: active ? "/app/inventory?filter=unknown" : undefined,
    },
    {
      done: salesDays > 0,
      label: t("dashboard.recordDailySales"),
      note: salesDays > 0 ? t("dashboard.salesHistoryIsAvailable") : t("dashboard.noPosNeededEnterSalesAt"),
      href: active ? "/app/sales" : undefined,
    },
    {
      done: documents > 0,
      label: t("dashboard.photographInvoicesWhenGoodsArrive"),
      note: documents > 0 ? t("dashboard.documentsAddedToStock", { documents }) : t("dashboard.stockaiReadsADraftYouConfirm"),
      href: active ? "/app/documents" : undefined,
    },
    { done: quotes > 0, label: t("dashboard.addSuppliersAndQuotes"), note: t("dashboard.toCompareAndOrder"), href: "/app/suppliers" },
  ];
  const doneCount = steps.filter((s) => s.done).length;

  return (
    <>
      <PageHeader
        title={store.name}
        subtitle={<span className="capitalize-first">{fmt.date(new Date(), { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" })} · {t(CATEGORY_LABEL[store.category as keyof typeof CATEGORY_LABEL])}</span>}
      />

      {stockCheck && <StockCheckNotice check={stockCheck} quiet />}

      {active === 0 && canCreate && (
        <section aria-label={t("dashboard.getStarted")} className="app-card mb-5 p-5">
          <h2 className="card-title">{t("dashboard.gettingStartedWithAnEmptyStore")}</h2>
          <p className="mt-1 text-[13px] text-muted">{t("dashboard.chooseOneWayToBuildYour")}</p>
          <div className="mt-4 grid gap-3 md:grid-cols-3">
            <StartOption icon={PackagePlus} title={t("dashboard.addProductsOneByOne")} text={t("dashboard.enterANameAndUnitAnd")} href="/app/products?new=1" />
            <StartOption icon={FileSpreadsheet} title={t("dashboard.importAProductListFromCsv")} text={t("dashboard.alreadyHaveAListInExcel")} href="/app/inventory/import" />
            <StartOption icon={ScanLine} title={t("dashboard.photographAPurchaseInvoice")} text={t("dashboard.onceYouHaveProductsPhotographAn")} href="/app/documents" />
          </div>
        </section>
      )}

      {/* Quick actions: big, thumb-friendly tiles on mobile */}
      <section aria-label={t("dashboard.quickActions")} className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <QuickAction icon={PackagePlus} label={t("common.addProduct")} href={canCreate ? "/app/products?new=1" : undefined} />
        <QuickAction icon={ScanLine} label={t("dashboard.scanInvoice")} href={hasPermission(access, "document.upload") ? "/app/documents" : undefined} />
        <QuickAction icon={ClipboardCheck} label={t("common.stockCount")} href="/app/inventory?filter=stale" />
        <QuickAction icon={ClipboardList} label={t("common.createPurchaseOrder")} href={hasPermission(access, "order.create") ? "/app/orders/new" : undefined} />
      </section>

      {finance && <FinanceTiles {...finance} />}

      <section aria-label={t("dashboard.keyFigures")} className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <MetricCard icon={Boxes} label={t("dashboard.activeProducts")} value={String(active)} note={inactive ? t("dashboard.inactiveProducts", { inactive }) : t("dashboard.membersInThisStore", { members })} />
            {counted > 0 ? (
              <MetricCard icon={PackageMinus} label={t("dashboard.runningLow")} value={String(stock?.low ?? 0)} note={stock?.unknown ? t("dashboard.productsHaveNoStockFigure", { unknown: stock.unknown }) : t("common.stockSafetyStock")} />
            ) : (
              <MetricCard icon={PackageMinus} label={t("dashboard.runningLow")} value="—" muted note={t("dashboard.noStockFiguresYetDoA")} />
            )}
            <MetricCard icon={ClipboardList} label={t("dashboard.openPurchaseOrders")} value={String(openOrders)} note={t("dashboard.notReceivedOrClosedYet")} />
            <MetricCard icon={ClipboardCheck} label={t("dashboard.ordersWaitingForApproval")} value={String(waitingOrders)} note={t("dashboard.theOwnerApprovesThem")} />
          </section>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-5">

          <section aria-label={t("dashboard.charts")} className="grid gap-5 md:grid-cols-2">
            {finance && <TrendCard sales={finance.sales} />}
            {finance && <StockBreakdown stock={finance.stock} bought={finance.bought} />}
            {finance && <BudgetCard access={access} />}
            {!fc && <ChartPlaceholder icon={LineChart} title={t("common.demandForecast")} need={t("dashboard.needsStockAndSales")} />}
          </section>
        </div>

        <aside className="space-y-5">
          <section className="app-card">
            <div className="card-head">
              <h2 className="card-title">{t("dashboard.doTheseFirst")}</h2>
              <span className="text-[12px] font-[560] text-muted">
                {doneCount}/{steps.length}
              </span>
            </div>
            <div className="px-5 pt-4">
              <div className="h-1.5 overflow-hidden rounded-full bg-canvas" role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={doneCount} aria-label={t("dashboard.setupProgress")}>
                <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${(doneCount / steps.length) * 100}%` }} />
              </div>
            </div>
            <ol className="px-2 py-2">
              {steps.map((s) => {
                const body = (
                  <>
                    {s.done ? (
                      <CheckCircle2 size={19} className="mt-0.5 shrink-0 text-success" />
                    ) : (
                      <span className="mt-0.5 h-[19px] w-[19px] shrink-0 rounded-full border-[1.5px] border-subtle" />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className={`block text-[13.5px] font-[560] ${s.done ? "text-muted line-through decoration-line" : "text-ink"}`}>{s.label}</span>
                      <span className="block text-[12px] text-subtle">{s.note}</span>
                    </span>
                    {s.href && !s.done && <ArrowRight size={16} className="mt-0.5 shrink-0 text-primary" />}
                  </>
                );
                return (
                  <li key={s.label}>
                    {s.href && !s.done ? (
                      <Link href={s.href} className="flex gap-3 rounded-lg px-3 py-2.5 transition-colors hover:bg-canvas">
                        {body}
                      </Link>
                    ) : (
                      <div className="flex gap-3 px-3 py-2.5">{body}</div>
                    )}
                  </li>
                );
              })}
            </ol>
          </section>

          <section className="app-card">
            <div className="card-head">
              <h2 className="card-title flex items-center gap-2">
                <Sparkles size={16} className="text-primary" />{" "}{t("dashboard.aiSuggestions")}
              </h2>
            </div>
            <ul className="divide-y divide-line-soft">
              {[
                { icon: PackagePlus, label: t("dashboard.productsToReorder"), value: fc ? String(fc.reorder) : null },
                { icon: AlertTriangle, label: t("dashboard.overstockedProducts"), value: fc ? String(fc.overstock) : null },
                { icon: PackageX, label: t("dashboard.deadStockNoSalesIn30"), value: fc ? String(fc.dead) : null },
                { icon: ClipboardList, label: t("dashboard.ordersWaitingForApproval"), value: String(waitingOrders), href: "/app/orders" },
              ].map(({ icon: Icon, label, value, href }) => (
                <li key={label} className="flex items-center gap-3 px-5 py-3">
                  <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-canvas text-subtle ring-1 ring-line-soft">
                    <Icon size={15} />
                  </span>
                  <span className="flex-1 text-[13px] text-muted">{label}</span>
                  {value !== null ? (
                    <Link href={href ?? (label.startsWith(t("common.deadStock")) || label.includes(t("dashboard.overstocked")) ? "/app/forecast/risk" : "/app/forecast/recommendations")} className="num text-[14px] font-[650] hover:underline">{value}</Link>
                  ) : (
                    <span className="text-[12px] text-subtle">{t("dashboard.noDataYet")}</span>
                  )}
                </li>
              ))}
            </ul>
            <p className="border-t border-line-soft px-5 py-3 text-[12px] leading-relaxed text-subtle">
              {t("dashboard.suggestionsAppearOnlyWhenThereAre", { value: fc ? t("dashboard.figuresFromTheForecastRunOf", { asOf: fmt.day(fc.asOf) }) : "" })}
            </p>
          </section>
        </aside>
      </div>
    </>
  );
}

type Finance = { sales: Awaited<ReturnType<typeof revenueSummary>>; stock: Awaited<ReturnType<typeof inventoryValuation>>; bought: Awaited<ReturnType<typeof purchasesSummary>> };

/** Revenue, stock value and gross profit of the last 30 days. "—" with the reason when the data is not enough. */
async function FinanceTiles({ sales, stock }: Finance) {
  const { t, fmt } = await getI18n();
  const main = sales.totals[0];
  const revenue = mainAndRest(fmt, sales.totals.map((x) => ({ currency: x.currency, minor: x.revenueMinor })));
  const value = mainAndRest(fmt, stock.totals);
  const partly = <span className="badge badge-warning mr-1.5">{t("finance.incomplete")}</span>;
  const profitGap = sales.quality.status === "NO_DATA" ? t("finance.noSalesInPeriod") : t("finance.notEnoughData");
  return (
    <section aria-label={t("finance.finance")} className="mb-5">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-[13px] font-[600] text-muted">{t("dashboard.last30DaysStockNow")}</h2>
        <Link href="/app/finance" className="inline-flex items-center gap-1 text-[12.5px] font-[560] text-primary-deep hover:underline">{t("finance.seeDetails")} <ArrowRight size={14} /></Link>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MetricCard icon={TrendingUp} label={t("finance.revenue")} value={revenue.value} muted={!main} note={<>{sales.quality.status === "INCOMPLETE" && partly}{revenue.rest || (sales.quality.status === "NO_DATA" ? t("finance.noSalesInPeriod") : t("finance.notMoneyReceived"))}</>} />
        <MetricCard icon={Wallet} label={t("dashboard.stockValue")} value={value.value} muted={!stock.totals.length} note={<>{stock.quality.status === "INCOMPLETE" && partly}{value.rest || (stock.quality.status === "INCOMPLETE" ? t("finance.productsWithoutCost", { n: stock.quality.productsWithoutCost }) : stock.quality.status === "NO_DATA" ? t("finance.noStock") : t("finance.atAverageCost"))}</>} />
        <MetricCard icon={Banknote} label={t("finance.grossProfit")} value={main?.grossProfitMinor == null ? "—" : fmt.money(main.grossProfitMinor, main.currency)} muted={main?.grossProfitMinor == null} note={main?.grossProfitMinor == null ? profitGap : t("finance.revenueMinusCost")} />
        <MetricCard icon={Percent} label={t("finance.grossMargin")} value={percent(fmt, main?.marginBps ?? null)} muted={main?.marginBps == null} note={main?.marginBps == null ? profitGap : t("finance.notNetProfit")} />
      </div>
    </section>
  );
}

async function TrendCard({ sales }: Pick<Finance, "sales">) {
  const { t } = await getI18n();
  const currency = sales.totals[0]?.currency;
  if (!currency || !sales.trend.some((d) => d.currency === currency)) return <ChartPlaceholder icon={TrendingUp} title={t("finance.revenueTrend")} need={t("finance.trendNeedsPrices")} />;
  return (
    <section className="app-card md:col-span-2">
      <div className="card-head">
        <h2 className="card-title">{t("finance.revenueTrend")} · {currency}</h2>
        <span className="text-[12px] text-muted">{t("finance.daysRecorded", { n: sales.quality.daysRecorded, all: sales.quality.daysInPeriod })}</span>
      </div>
      <div className="p-4 sm:p-5"><RevenueTrend currency={currency} days={trendDays(sales.trend, sales.period, currency)} /></div>
    </section>
  );
}

async function StockBreakdown({ stock, bought }: Pick<Finance, "stock" | "bought">) {
  const { t, fmt } = await getI18n();
  const amount = (totals: { currency: string; minor: string }[], none: string) => totals.map((x) => fmt.money(x.minor, x.currency)).join(" · ") || none;
  const risk = (g: Finance["stock"]["deadStock"]) => (g.status === "NO_DATA" ? t("finance.needsForecast") : g.products === 0 ? fmt.money("0", stock.currency) : amount(g.totals, t("finance.costMissing")));
  const rows = [
    { label: t("finance.deadStockValue"), value: risk(stock.deadStock), open: stock.deadStock.status === "INCOMPLETE" },
    { label: t("finance.overstockValue"), value: risk(stock.overstock), open: stock.overstock.status === "INCOMPLETE" },
    { label: t("finance.goodsReceived30Days"), value: amount(bought.totals, bought.quality.status === "NO_DATA" ? t("dashboard.noDataYet") : t("finance.costMissing")), open: bought.quality.status === "INCOMPLETE" },
  ];
  return (
    <section className="app-card">
      <div className="card-head"><h2 className="card-title">{t("dashboard.stockBreakdown")}</h2><Link href="/app/finance?tab=stock" className="text-[12.5px] font-[560] text-primary-deep hover:underline">{t("finance.seeDetails")}</Link></div>
      <dl className="divide-y divide-line-soft">
        {rows.map((r) => (
          <div key={r.label} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-5 py-3">
            <dt className="text-[13px] text-muted">{r.label}</dt>
            <dd className="num text-[14px]">{r.open && <span className="badge badge-warning mr-1.5">{t("finance.incomplete")}</span>}{r.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function StartOption({ icon: Icon, title, text, href }: { icon: LucideIcon; title: string; text: string; href: string }) {
  return (
    <Link href={href} className="flex gap-3 rounded-xl p-4 ring-1 ring-line-soft transition-colors hover:bg-canvas hover:ring-line">
      <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-light text-primary">
        <Icon size={18} strokeWidth={1.8} />
      </span>
      <span className="min-w-0">
        <span className="block text-[13.5px] font-[600] text-ink">{title}</span>
        <span className="mt-0.5 block text-[12.5px] text-muted">{text}</span>
      </span>
    </Link>
  );
}

async function QuickAction({ icon: Icon, label, href }: { icon: LucideIcon; label: string; href?: string }) {
  const { t } = await getI18n();
  const inner = (
    <>
      <span className={`inline-flex h-10 w-10 items-center justify-center rounded-xl ${href ? "bg-primary-light text-primary" : "bg-canvas text-subtle ring-1 ring-line-soft"}`}>
        <Icon size={19} strokeWidth={1.8} />
      </span>
      <span className="min-w-0">
        <span className={`block text-[13.5px] font-[600] ${href ? "text-ink" : "text-muted"}`}>{label}</span>
        <span className="block text-[11.5px] text-subtle">{href ? t("dashboard.openNow") : t("dashboard.notForYourRole")}</span>
      </span>
    </>
  );
  const cls = "app-card flex min-h-[68px] items-center gap-3 p-3.5 sm:p-4";
  return href ? (
    <Link href={href} className={`${cls} transition-[box-shadow,border-color] duration-200 hover:border-primary-soft/60 hover:shadow-[0_4px_14px_-6px_rgb(244_81_44/0.25)]`}>
      {inner}
    </Link>
  ) : (
    <div className={`${cls} border-dashed shadow-none`} aria-disabled="true">
      {inner}
    </div>
  );
}

async function ChartPlaceholder({ icon: Icon, title, need }: { icon: LucideIcon; title: string; need: string }) {
  const { t } = await getI18n();
  return (
    <section className="app-card flex flex-col">
      <div className="card-head">
        <h2 className="card-title">{title}</h2>
        <span className="badge badge-neutral">{t("dashboard.noDataYet")}</span>
      </div>
      <div className="relative flex min-h-[180px] flex-1 flex-col items-center justify-center px-6 py-8 text-center">
        {/* empty axes only: no shape that could be read as data */}
        <div aria-hidden className="absolute inset-x-6 bottom-8 top-6 flex flex-col justify-between">
          {[0, 1, 2, 3].map((i) => (
            <span key={i} className="h-px w-full border-t border-dashed border-line-soft" />
          ))}
        </div>
        <span className="relative inline-flex h-9 w-9 items-center justify-center rounded-lg bg-white text-subtle ring-1 ring-line-soft">
          <Icon size={17} />
        </span>
        <p className="relative mt-2.5 max-w-[240px] text-[12.5px] leading-relaxed text-muted">{need}</p>
      </div>
    </section>
  );
}
