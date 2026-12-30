import { getI18n, pageTitle } from "@/lib/i18n/server";
import { Suspense } from "react";
import { cookies } from "next/headers";
import Link from "@/components/ui/Link";
import { ArrowRight, Banknote, Boxes, ClipboardList, PackageMinus, PackagePlus, ScanLine, TrendingUp, Wallet, type LucideIcon } from "lucide-react";
import { BestSellers } from "@/components/app/dashboard/BestSellers";
import { RestockCard } from "@/components/app/dashboard/RestockCard";
import { StockRing } from "@/components/app/dashboard/StockRing";
import { MyMoney } from "@/components/app/chain/MyMoney";
import { BudgetCard } from "@/components/app/finance/BudgetCard";
import { percent } from "@/components/app/finance/MoneyText";
import { RevenueTrend } from "@/components/app/finance/RevenueTrend";
import { trendDays } from "@/components/app/finance/trend-days";
import { StockCheckNotice } from "@/components/app/inventory/StockCheckNotice";
import { DemoGuide } from "@/components/app/setup/DemoGuide";
import { FirstOrder } from "@/components/app/setup/FirstOrder";
import { NextActions } from "@/components/app/NextActions";
import { CardSkeleton } from "@/components/ui/CardSkeleton";
import { MetricCard } from "@/components/ui/MetricCard";
import { PageHeader } from "@/components/ui/PageHeader";
import { CATEGORY_LABEL } from "@/lib/i18n/labels";
import { getAppContext } from "@/lib/server/active-store";
import { getDb } from "@/lib/server/db";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { latestForecast, ownerWalletRecord } from "@/lib/server/store-records";
import { getBudget } from "@/lib/server/services/budget";
import { inventoryValuation, purchasesSummary, resolvePeriod, revenueSummary } from "@/lib/server/services/finance";
import { listForecastItems } from "@/lib/server/services/forecast";
import { getStockCheck } from "@/lib/server/services/inventory";
import { orderTodos, storeTodos } from "@/lib/server/services/next-actions";
import { firstOrderPath, getSetup, SKIP_COOKIE } from "@/lib/server/services/setup";

export const generateMetadata = pageTitle("dashboard.overviewPageTitle");

export default async function DashboardPage() {
  const { t, fmt } = await getI18n();
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "store.read");
  const period = resolvePeriod({ period: "30d" }, store.timezone);
  const money = hasPermission(access, "finance.read");
  const [setup, orders, todos, openOrders, finance, budget, stockCheck, wallet, restock, run] = await Promise.all([
    cookies().then((c) => getSetup(access, c.get(SKIP_COOKIE)?.value ?? "")),
    orderTodos(access),
    storeTodos(access),
    getDb().purchaseOrder.count({ where: { storeId: access.storeId, status: { notIn: ["CLOSED", "CANCELED", "REJECTED"] } } }),
    money ? Promise.all([revenueSummary(access, period, { products: 5 }), inventoryValuation(access, { products: 0, missing: 0 }), purchasesSummary(access, period)]).then(([sales, stock, bought]) => ({ sales, stock, bought })) : null,
    money ? getBudget(access) : null,
    hasPermission(access, "inventory.correct") ? getStockCheck(access) : null,
    store.mode === "ARC_TESTNET" && hasPermission(access, "treasury.read") ? ownerWalletRecord(access.storeId) : null,
    hasPermission(access, "forecast.read") ? listForecastItems(access, { orderRecommended: true, sort: "risk", dir: "asc", pageSize: 4 }) : null,
    hasPermission(access, "forecast.read") ? latestForecast(access.storeId) : null,
  ]);
  const path = setup.current === "START" && !store.isSynthetic ? await firstOrderPath(access, setup) : null;
  const step = setup.steps.indexOf(setup.current);
  const known = setup.counted > 0;
  const left = budget?.spendableMinor ?? null;
  const main = finance?.sales.totals[0] ?? null;
  const best = main ? finance!.sales.products.filter((p) => p.currency === main.currency && BigInt(p.revenueMinor) > 0n) : [];
  const suggest = setup.products > 0 ? restock : null;
  const actions = !path && (setup.products > 0 || orders.mine.length + orders.waiting.length > 0);
  const open = finance?.sales.quality.status === "INCOMPLETE" && <span className="badge badge-warning mr-1.5">{t("finance.incomplete")}</span>;
  return (
    <>
      <PageHeader
        title={store.name}
        subtitle={<span className="capitalize-first">{fmt.date(new Date(), { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" })} · {t(CATEGORY_LABEL[store.category as keyof typeof CATEGORY_LABEL])}</span>}
        action={
          <>
            {hasPermission(access, "document.upload") && <Link href="/app/documents" className="btn btn-ghost btn-sm"><ScanLine size={15} />{t("dashboard.scanInvoice")}</Link>}
            {hasPermission(access, "order.create") && <Link href="/app/orders/new" className="btn btn-ghost btn-sm"><ClipboardList size={15} />{t("common.createPurchaseOrder")}</Link>}
          </>
        }
      />

      {store.isSynthetic && <DemoGuide access={access} />}

      {setup.current !== "START" && !store.isSynthetic && (
        <section aria-label={t("setup.title")} className="app-card mb-5 flex flex-col gap-4 border-primary-soft/50 p-5 sm:flex-row sm:items-center sm:px-6">
          <div className="min-w-0 flex-1">
            <p className="text-[12.5px] font-[600] text-primary-deep">{t("todo.setup", { n: step + 1, all: setup.steps.length })}</p>
            <h2 className="mt-0.5 text-[16px] font-[640]">{t(`setup.${setup.current}.title`)}</h2>
            <p className="mt-0.5 text-[13px] leading-relaxed text-muted">{t(`setup.${setup.current}.why`)}</p>
          </div>
          <Link href="/app/setup" className="btn btn-primary shrink-0 self-start sm:self-center">{t("todo.setup.do")}<ArrowRight size={16} /></Link>
        </section>
      )}

      {path && (
        <section className="app-card mb-5 border-primary-soft/50 px-5 pb-2 pt-5 sm:px-6" aria-labelledby="first-title">
          <h2 id="first-title" className="text-[16px] font-[640]">{t("first.title")}</h2>
          <p className="mt-0.5 text-[13px] leading-relaxed text-muted">{t("first.intro")}</p>
          <div className="mt-2"><FirstOrder path={path} /></div>
        </section>
      )}

      {stockCheck && <StockCheckNotice check={stockCheck} quiet />}

      {/* the balance is read from the chain; the page does not wait for it */}
      {store.mode === "ARC_TESTNET" && hasPermission(access, "treasury.read") && <Suspense fallback={wallet && <CardSkeleton className="mb-5" />}><MyMoney access={access} /></Suspense>}

      <section aria-label={t("dashboard.keyFigures")} className="kpis mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-5">
        {main ? (
          <>
            <Figure href="/app/finance"><MetricCard icon={TrendingUp} label={t("finance.revenue")} value={fmt.money(main.revenueMinor, main.currency)} note={<>{open}{t("finance.last30Days")}</>} /></Figure>
            <Figure href="/app/finance"><MetricCard icon={Banknote} label={t("finance.grossProfit")} value={main.grossProfitMinor === null ? "—" : fmt.money(main.grossProfitMinor, main.currency)} muted={main.grossProfitMinor === null} note={main.grossProfitMinor === null ? t("finance.notEnoughData") : t("finance.last30Days")} /></Figure>
            <Figure href="/app/finance?tab=stock"><StockValue stock={finance!.stock} /></Figure>
          </>
        ) : (
          <>
            <Figure href="/app/inventory?filter=low"><MetricCard icon={PackageMinus} label={t("dashboard.stockState")} value={known ? String(todos.out + todos.low) : "—"} muted={!known} note={known ? t("dashboard.stockStateNote", { out: todos.out, low: todos.low }) : t("dashboard.noStockFiguresYetDoA")} /></Figure>
            <Figure href="/app/forecast/recommendations"><MetricCard icon={PackagePlus} label={t("dashboard.toOrder")} value={todos.reorder ? String(todos.reorder.n) : "—"} muted={!todos.reorder} note={t(todos.reorder ? "dashboard.toOrderNote" : "dashboard.toOrderNone")} /></Figure>
            {budget && <Figure href="/app/treasury"><MetricCard icon={Wallet} label={t("dashboard.budgetLeft")} value={left === null ? "—" : fmt.money(left.startsWith("-") ? "0" : left, budget.currency)} muted={left === null} note={left === null ? t("dashboard.budgetNone") : t(budget.source === "VAULT" ? "budget.fromVault" : "budget.title")} /></Figure>}
          </>
        )}
        <Figure href="/app/orders"><MetricCard icon={ClipboardList} label={t("dashboard.openPurchaseOrders")} value={String(openOrders)} note={t("dashboard.openOrdersNote", { n: orders.mine.length })} /></Figure>
      </section>

      <div className="bento">
        {/* an empty store has one job: the setup above */}
        {(actions || finance) && (
          <div className={`flex flex-col gap-4 lg:gap-5 ${suggest ? "lg:col-span-7" : "lg:col-span-12"}`}>
            {actions && <NextActions quiet={store.isSynthetic} access={access} orders={orders} store={todos} />}
            {finance && <StockBreakdown stock={finance.stock} bought={finance.bought} />}
          </div>
        )}
        {suggest && <RestockCard list={suggest} hasRun={run !== null} className={`max-lg:order-first ${actions || finance ? "lg:col-span-5" : "lg:col-span-12"}`} />}
        {finance && <TrendCard sales={finance.sales} className={known ? "lg:col-span-8" : "lg:col-span-12"} />}
        {known && <StockRing products={setup.products} counts={todos} className={finance ? "lg:col-span-4" : "lg:col-span-12"} />}
        {best.length > 0 && <BestSellers products={best} className="lg:col-span-6" />}
        {finance && <div className={best.length > 0 ? "lg:col-span-6" : "lg:col-span-12"}><BudgetCard access={access} /></div>}
      </div>
    </>
  );
}

const Figure = ({ href, children }: { href: string; children: React.ReactNode }) => <Link href={href} className="lift">{children}</Link>;

type Finance = { sales: Awaited<ReturnType<typeof revenueSummary>>; stock: Awaited<ReturnType<typeof inventoryValuation>>; bought: Awaited<ReturnType<typeof purchasesSummary>> };

async function StockValue({ stock }: Pick<Finance, "stock">) {
  const { t, fmt } = await getI18n();
  const [first, ...rest] = stock.totals;
  const note = rest.map((x) => fmt.money(x.minor, x.currency)).join(" · ") || t(stock.quality.status === "NO_DATA" ? "finance.noStock" : "finance.atAverageCost");
  return <MetricCard icon={Boxes} label={t("dashboard.stockValue")} value={first ? fmt.money(first.minor, first.currency) : "—"} muted={!first} note={<>{stock.quality.status === "INCOMPLETE" && <span className="badge badge-warning mr-1.5">{t("finance.incomplete")}</span>}{note}</>} />;
}

/** goods and gross profit: together they are the revenue */
const PART = ["bg-glow", "bg-primary-deep"];

async function TrendCard({ sales, className }: Pick<Finance, "sales"> & { className: string }) {
  const { t, fmt } = await getI18n();
  const main = sales.totals[0];
  const currency = main?.currency;
  const gap = t("finance.notEnoughData");
  const figures = main ? [
    [t("finance.cogs"), main.cogsMinor == null ? gap : fmt.money(main.cogsMinor, main.currency)],
    [t("finance.grossProfit"), main.grossProfitMinor == null ? gap : fmt.money(main.grossProfitMinor, main.currency)],
    [t("finance.grossMargin"), main.marginBps == null ? gap : percent(fmt, main.marginBps)],
  ] : [];
  // what the revenue is made of; not drawn when a part is unknown or the goods cost more than they brought
  const profit = main?.grossProfitMinor == null || BigInt(main.grossProfitMinor) < 0n || BigInt(main.revenueMinor) <= 0n ? null : (Number(main.grossProfitMinor) / Number(main.revenueMinor)) * 100;
  if (!currency || !sales.trend.some((d) => d.currency === currency)) return <ChartPlaceholder icon={TrendingUp} title={t("finance.revenueTrend")} need={t("finance.trendNeedsPrices")} className={className} />;
  return (
    <section className={`app-card ${className}`}>
      <div className="card-head">
        <h2 className="card-title">{t("finance.revenueTrend")} · {currency}</h2>
        <span className="text-[12px] text-muted">{sales.quality.status === "INCOMPLETE" && <span className="badge badge-warning mr-1.5">{t("finance.incomplete")}</span>}{t("finance.daysRecorded", { n: sales.quality.daysRecorded, all: sales.quality.daysInPeriod })}</span>
      </div>
      <dl className="flex flex-wrap gap-x-10 gap-y-3 px-5 pt-4 sm:px-6">
        {figures.map(([k, v], i) => <div key={k}><dt className="flex items-center gap-1.5 text-[12.5px] text-muted">{profit !== null && PART[i] && <span aria-hidden className={`size-2.5 rounded-full ${PART[i]}`} />}{k}</dt><dd className="num text-[18px] font-[640]">{v}</dd></div>)}
        <Link href="/app/finance" className="ml-auto self-end text-[12.5px] font-[560] text-primary-deep hover:underline">{t("finance.seeDetails")}</Link>
      </dl>
      {profit !== null && (
        <div aria-hidden className="mx-5 mt-3 flex h-2.5 gap-0.5 overflow-hidden rounded-full sm:mx-6">
          <span className={PART[0]} style={{ width: `${100 - profit}%` }} /><span className={`flex-1 ${PART[1]}`} />
        </div>
      )}
      <div className="p-4 sm:p-5"><RevenueTrend currency={currency} days={trendDays(sales.trend, sales.period, currency)} /></div>
    </section>
  );
}

async function StockBreakdown({ stock, bought }: Pick<Finance, "stock" | "bought">) {
  const { t, fmt } = await getI18n();
  const amount = (totals: { currency: string; minor: string }[], none: string) => totals.map((x) => fmt.money(x.minor, x.currency)).join(" · ") || none;
  const risk = (g: Finance["stock"]["deadStock"]) => (g.status === "NO_DATA" ? t("finance.needsForecast") : g.products === 0 ? fmt.money("0", stock.currency) : amount(g.totals, t("finance.costMissing")));
  const rows = [
    { label: t("dashboard.stockValue"), value: amount(stock.totals, stock.quality.status === "INCOMPLETE" ? t("finance.costMissing") : t("finance.noStock")), open: stock.quality.status === "INCOMPLETE" },
    { label: t("finance.deadStockValue"), value: risk(stock.deadStock), open: stock.deadStock.status === "INCOMPLETE" },
    { label: t("finance.overstockValue"), value: risk(stock.overstock), open: stock.overstock.status === "INCOMPLETE" },
    { label: t("finance.goodsReceived30Days"), value: amount(bought.totals, bought.quality.status === "NO_DATA" ? t("dashboard.noDataYet") : t("finance.costMissing")), open: bought.quality.status === "INCOMPLETE" },
  ];
  return (
    <section className="app-card flex-1">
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

async function ChartPlaceholder({ icon: Icon, title, need, className }: { icon: LucideIcon; title: string; need: string; className: string }) {
  const { t } = await getI18n();
  return (
    <section className={`app-card flex flex-col ${className}`}>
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
