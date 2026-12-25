import { getI18n, pageTitle } from "@/lib/i18n/server";
import Link from "next/link";
import { AlertTriangle, Boxes, ClipboardCheck, LineChart, PackageX, ShieldAlert } from "lucide-react";
import { DaysBars } from "@/components/app/forecast/Charts";
import { RecalcButton } from "@/components/app/forecast/RecalcButton";
import { ForecastTabs } from "@/components/app/forecast/ForecastTabs";
import { EmptyState } from "@/components/ui/EmptyState";
import { MetricCard } from "@/components/ui/MetricCard";
import { PageHeader } from "@/components/ui/PageHeader";
import { getAppContext } from "@/lib/server/active-store";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { getForecastOverview, listForecastItems } from "@/lib/server/services/forecast";
import { CONFIDENCE_LABEL, INFERRED_LABEL, OUTCOME_LABEL, RISK_LABEL, SCHEDULE_NOTE } from "@/lib/i18n/forecast";

export const generateMetadata = pageTitle("forecast.demandForecastPageTitle");

export default async function ForecastPage() {
  const { t, fmt } = await getI18n();
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "forecast.read");
  const f = await getForecastOverview(access);
  const canRun = hasPermission(access, "forecast.run");
  // store-wide numbers come from the database over every product of the run; the priority list is one page
  const agg = f.aggregates;
  const needsAction = agg?.needsAction ?? 0;
  const noData = agg?.noData ?? 0;
  const dead = agg?.dead ?? 0;
  const withForecast = agg?.withForecast ?? 0;
  const horizon = (h: "7" | "14" | "30") => {
    const v = agg?.horizons[h];
    return !v || v.products === 0 ? null : v.total;
  };
  const priority = f.run
    ? (await listForecastItems(access, { sort: "risk", dir: "asc", withDays: true, pageSize: 10 })).items
    : [];

  return (
    <>
      <PageHeader
        title={t("common.demandForecast")}
        subtitle={
          f.run
            ? t("forecast.calculatedBasedOnDataUpTo", { value: fmt.dateTime(f.run.completedAt ?? f.run.asOf), asOf: fmt.day(f.run.asOf) })
            : t("forecast.noResultsYetAtLeastOne")
        }
        action={canRun ? <RecalcButton storeId={store.id} active={f.activeRun ? { id: f.activeRun.id, status: f.activeRun.status } : null} /> : undefined}
      />

      <ForecastTabs active="overview" />

      {f.store.isSynthetic && (
        <div className="mb-4 flex items-start gap-2 rounded-lg border border-line px-4 py-3 text-[13px]">
          <span className="badge badge-neutral">DEMO</span>
          <span className="text-muted">{t("forecast.thisStoreUsesSampleDataThe")}</span>
        </div>
      )}

      {f.stale && !f.activeRun && (
        <div role="status" className="mb-4 flex items-start gap-2 rounded-lg border border-line px-4 py-3 text-[13px] text-muted">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />
          <span>{t("forecast.thereIsNewerDataSalesCounts")}</span>
        </div>
      )}

      {!f.run ? (
        <div className="app-card">
          <EmptyState
            icon={LineChart}
            title={t("forecast.noForecastResultsYet")}
            action={canRun ? <RecalcButton storeId={store.id} active={f.activeRun ? { id: f.activeRun.id, status: f.activeRun.status } : null} /> : undefined}
          >
            {t("forecast.recordSalesOrCountStockThen")}
          </EmptyState>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <MetricCard icon={Boxes} label={t("forecast.productsCalculated")} value={fmt.num(agg?.products ?? 0, 0)} note={t("forecast.withAForecast", { withForecast })} />
            <MetricCard icon={ClipboardCheck} label={t("forecast.suggestionsToReview")} value={fmt.num(needsAction, 0)} note={t("forecast.outOfStockRunningLowOr")} />
            <MetricCard icon={PackageX} label={t("forecast.missingData")} value={fmt.num(noData, 0)} note={t("forecast.notEnoughSalesOrStockData")} muted={noData === 0} />
            <MetricCard icon={ShieldAlert} label={t("common.deadStock")} value={fmt.num(dead, 0)} note={t("forecast.noSalesIn30Days")} muted={dead === 0} />
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_1.2fr]">
            <section className="app-card p-4 sm:p-5">
              <h2 className="card-title">{t("forecast.expectedDemandWholeStore")}</h2>
              <p className="mt-1 text-[13px] text-muted">{t("forecast.totalExpectedSalesOfProductsThat")}</p>
              <dl className="mt-4 divide-y divide-line">
                {(["7", "14", "30"] as const).map((h) => {
                  const v = horizon(h);
                  return (
                    <div key={h} className="flex items-baseline justify-between py-3">
                      <dt className="text-[14px]">{t("common.nextDays", { h })}</dt>
                      <dd className="num text-[20px] font-[650]">{v === null ? "—" : fmt.num(v, 0)}</dd>
                    </div>
                  );
                })}
              </dl>
              <p className="mt-3 text-[12px] text-muted">{t(SCHEDULE_NOTE)}</p>
            </section>

            <section className="app-card p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="card-title">{t("forecast.sortedByDaysOfStockLeft")}</h2>
                <Link href="/app/forecast/risk" className="btn btn-quiet btn-sm">{t("forecast.viewRisks")}</Link>
              </div>
              {priority.length === 0 ? (
                <p className="mt-4 text-[14px] text-muted">{t("forecast.noProductHasEnoughDataTo")}</p>
              ) : (
                <div className="mt-4">
                  <DaysBars rows={priority.map((i) => ({ name: i.name, days: i.daysOfSupply ?? 0, risk: i.risk }))} />
                </div>
              )}
            </section>
          </div>

          <section className="app-card mt-4 p-4 sm:p-5">
            <h2 className="card-title">{t("forecast.howToReadTheResults")}</h2>
            <ul className="mt-3 list-disc space-y-1.5 pl-5 text-[14px] text-muted">
              <li>{t("forecast.eachProductHasAForecastSource", { value: Object.values(OUTCOME_LABEL).map((k) => t(k)).join(" · ") + ` · ${t(INFERRED_LABEL)}` })}</li>
              <li>{t("forecast.confidenceLowMeansYouShouldCheck", { value: Object.values(CONFIDENCE_LABEL).map((k) => t(k)).join(" · ") })}</li>
              <li>{t("forecast.riskLevel", { value: Object.values(RISK_LABEL).map((k) => t(k)).join(" · ") })}</li>
              <li>{t("forecast.dataComesFromRecordedSalesStock")}</li>
            </ul>
          </section>
          <p className="mt-4 text-[12px] text-subtle">{t("forecast.algorithmVersionProductsMs", { algorithmVersion: f.run.algorithmVersion, itemCount: f.run.itemCount, value: f.run.durationMs ?? "—" })}</p>
        </>
      )}
    </>
  );
}
