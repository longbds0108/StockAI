import { getI18n, pageTitle } from "@/lib/i18n/server";
import Link from "next/link";
import { ClipboardCheck } from "lucide-react";
import { RecalcButton } from "@/components/app/forecast/RecalcButton";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { getDb } from "@/lib/server/db";
import { getAppContext } from "@/lib/server/active-store";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { getForecastOverview, listForecastItems } from "@/lib/server/services/forecast";
import { OrderProposals } from "@/components/app/procurement/OrderProposals";
import { onOpenOrder } from "@/lib/server/services/buy-plan";
import { restockPlan } from "@/lib/server/services/budget";
import { orderProposals } from "@/lib/server/services/order-proposals";
import { Pager } from "@/components/app/forecast/Pager";
import { BUDGET_LABEL, BUDGET_TONE, CONFIDENCE_LABEL, CONFIDENCE_TONE, FLAG_LABEL, RISK_LABEL, RISK_TONE } from "@/lib/i18n/forecast";

export const generateMetadata = pageTitle("forecast.reorderSuggestionsPageTitle");

export default async function RecommendationsPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const { t, fmt } = await getI18n();
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "forecast.read");
  const sp = await searchParams;
  const f = await getForecastOverview(access);
  const canRun = hasPermission(access, "forecast.run");
  // one page of recommendations, most urgent first; the count is over all products of the run
  const list = f.run
    ? await listForecastItems(access, { orderRecommended: true, sort: "risk", dir: "asc", page: Math.max(1, Number(sp.page) || 1), pageSize: 25 })
    : { items: [], page: { page: 1, pageSize: 25, total: 0, totalPages: 1 } };
  const rows = list.items;
  const plan = f.run ? await restockPlan(access) : null;
  const proposals = f.run ? await orderProposals(access, 6) : [];
  const busy = f.run ? await onOpenOrder(access) : {};
  const mayOrder = hasPermission(access, "order.create");
  const usdc = (v: string | null) => fmt.money(v, "USDC");
  // the forecast knows invoice prices only; when a quote gives the cost shown here, its note would contradict it
  const notes = (i: (typeof rows)[number]) => i.replenishment.flags.filter((c) => c !== "NO_UNIT_COST" || !plan?.items[i.productId]?.costMinor);
  const cost = (i: (typeof rows)[number]) => {
    const own = plan?.items[i.productId];
    if (own?.costMinor) return usdc(own.costMinor);
    return i.expectedCostMinor && i.costCurrency ? fmt.money(i.expectedCostMinor, i.costCurrency) : "—";
  };
  const fits = (id: string) => {
    const status = plan?.hasBudget ? plan.items[id]?.status : undefined;
    return status ? <span className={`badge badge-${BUDGET_TONE[status] ?? "neutral"}`}>{t(BUDGET_LABEL[status] ?? status)}</span> : null;
  };
  /** why it should be ordered, in one line; the full working is on the product's page */
  const why = (i: (typeof rows)[number]) => (i.onHand === null ? t("suggest.whyUnknown", { mean: fmt.num(i.dailyMean, 1) }) : t("suggest.why", { onHand: fmt.num(i.onHand, 0), days: i.daysOfSupply === null ? "—" : fmt.num(i.daysOfSupply, 0), mean: fmt.num(i.dailyMean, 1) }));
  const act = (i: (typeof rows)[number]) => {
    const order = busy[i.productId];
    if (order) return <Link href={`/app/orders/${order.id}`} className="btn btn-quiet btn-sm">{t("suggest.onOrder", { number: order.number })}</Link>;
    if (!mayOrder) return null;
    return plan?.items[i.productId]?.source === "QUOTE" ? <Link href={`/app/orders/new?product=${i.productId}`} className="btn btn-ghost btn-sm">{t("suggest.order")}</Link> : <Link href="/app/suppliers" className="btn btn-quiet btn-sm">{t("suggest.needPrice")}</Link>;
  };
  const total = list.page.total;
  // "nothing to order" would be wrong for a product nobody counted or whose sales are unknown
  const missing = { counts: 0, sales: 0 };
  if (f.run && total === 0) {
    const where = { storeId: access.storeId, active: true };
    [missing.counts, missing.sales] = await Promise.all([
      getDb().product.count({ where: { ...where, balance: null } }),
      getDb().product.count({ where: { ...where, estimatedDailySales: null, dailySales: { none: {} } } }),
    ]);
  }
  const runBtn = canRun ? <RecalcButton storeId={store.id} active={f.activeRun ? { id: f.activeRun.id, status: f.activeRun.status } : null} /> : undefined;

  return (
    <>
      <PageHeader
        title={t("common.reorderSuggestions")}
        subtitle={f.run ? t("forecast.calculatedSuggestionsOnlyNothingIsOrdered", { asOf: fmt.day(f.run.asOf) }) : t("common.noForecastResultsYet")}
        action={runBtn}
      />

      {f.stale && !f.activeRun && f.run && <p role="status" className="mb-4 text-[13px] text-muted">{t("forecast.thereIsNewerDataSinceThe2")}</p>}

      {!f.run ? (
        <div className="app-card">
          <EmptyState icon={ClipboardCheck} title={t("common.noSuggestionsYet")} action={runBtn}>
            {t("forecast.suggestionsNeedAForecastRunWith")}
          </EmptyState>
        </div>
      ) : total === 0 ? (
        <div className="app-card">
          {missing.counts + missing.sales > 0 ? (
            <EmptyState icon={ClipboardCheck} title={t("suggest.needData")} compact action={
              <div className="flex flex-wrap justify-center gap-2">
                {missing.counts > 0 && <Link href="/app/inventory?filter=unknown" className="btn btn-primary btn-sm">{t("suggest.count", { n: missing.counts })}</Link>}
                {missing.sales > 0 && <Link href="/app/sales" className={`btn btn-sm btn-${missing.counts > 0 ? "ghost" : "primary"}`}>{t("suggest.sales", { n: missing.sales })}</Link>}
              </div>
            }>
              {t("suggest.needDataWhy")}
            </EmptyState>
          ) : (
            <EmptyState icon={ClipboardCheck} title={t("forecast.nothingToReorderRightNow")} compact>
              {t("forecast.noProductIsBelowItsReorder")}
            </EmptyState>
          )}
        </div>
      ) : (
        <>
          <p className="mb-3 text-[13px] text-muted">{t("forecast.productsToReviewQuantitiesAreSuggestions", { total })}</p>
          {proposals.length > 0 && (
            <section className="app-card mb-4 p-4" aria-label={t("proposal.title")}>
              <h2 className="text-[15px] font-[640]">{t("proposal.title")}</h2>
              <p className="hint mb-3">{t("proposal.hint")}</p>
              <OrderProposals items={proposals} />
            </section>
          )}

          {plan && (
            <div className="app-card mb-4 space-y-1 p-4 text-[13.5px]" data-testid="restock-plan">
              <p>{plan.spendableMinor !== null ? t("budget.plan", { total: usdc(plan.totalMinor), fits: usdc(plan.fitsMinor), spendable: usdc(plan.spendableMinor) }) : t("budget.planNoBudget", { total: usdc(plan.totalMinor) })}</p>
              {plan.withoutPrice > 0 && <p className="text-muted">{t("budget.planMissing", { n: plan.withoutPrice })}</p>}
              <p className="text-[12px] text-subtle">{t("budget.planNoFees")}</p>
            </div>
          )}

          <div className="hidden overflow-x-auto lg:block">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t("common.products")}</th>
                  <th className="text-right">{t("common.suggestedOrder")}</th>
                  <th className="text-right">{t("common.expectedCost")}</th>
                  <th>{t("forecast.risk")}</th>
                  <th><span className="sr-only">{t("suggest.action")}</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((i) => (
                  <tr key={i.productId}>
                    <td>
                      <Link href={`/app/forecast/${i.productId}`} className="font-[600] hover:underline">{i.name}</Link>
                      <div className="text-[12.5px] text-muted">{why(i)}</div>
                    </td>
                    <td className="num text-right font-[650]">{fmt.num(i.reorderQty, 0)} {fmt.unit(i.baseUnit)}</td>
                    <td className="num text-right">{cost(i)}<span className="mt-1 block">{fits(i.productId)}</span></td>
                    <td><span className={`badge badge-${RISK_TONE[i.risk]}`}>{t(RISK_LABEL[i.risk])}</span><span className="mt-1 block text-[12px] text-subtle">{t("suggest.confidence", { level: t(CONFIDENCE_LABEL[i.confidence]) })}</span></td>
                    <td className="text-right">{act(i)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="grid gap-3 lg:hidden">
            {rows.map((i) => (
              <li key={i.productId} className="app-card p-4">
                <div className="flex items-start justify-between gap-2">
                  <Link href={`/app/forecast/${i.productId}`} className="font-[600] hover:underline">{i.name}</Link>
                  <span className={`badge badge-${CONFIDENCE_TONE[i.confidence]}`}>{t(CONFIDENCE_LABEL[i.confidence])}</span>
                </div>
                <p className="mt-1 text-[12.5px] text-muted">{why(i)}</p>
                <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-[13px]">
                  <dt className="text-muted">{t("common.suggestedOrder")}</dt><dd className="num text-right font-[650]">{fmt.num(i.reorderQty, 0)} {fmt.unit(i.baseUnit)}</dd>
                  <dt className="text-muted">{t("common.expectedCost")}</dt><dd className="num text-right">{cost(i)} {fits(i.productId)}</dd>
                  <dt className="text-muted">{t("forecast.risk")}</dt><dd className="text-right">{t(RISK_LABEL[i.risk])}</dd>
                </dl>
                {notes(i).length > 0 && (
                  <p className="mt-2 text-[12px] text-subtle">{notes(i).map((c) => t(FLAG_LABEL[c] ?? c)).join(" ")}</p>
                )}
                <div className="mt-3">{act(i)}</div>
              </li>
            ))}
          </ul>
          <Pager basePath="/app/forecast/recommendations" params={{}} page={list.page.page} totalPages={list.page.totalPages} total={total} />
        </>
      )}
    </>
  );
}
