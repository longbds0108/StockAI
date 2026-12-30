import { getI18n, pageTitle } from "@/lib/i18n/server";
import Link from "@/components/ui/Link";
import { notFound } from "next/navigation";
import { ArrowLeft, Boxes, LineChart, Target } from "lucide-react";
import { DemandChart, StockPathChart } from "@/components/app/forecast/Charts";
import { ProductSettingsForm } from "@/components/app/forecast/ProductSettingsForm";
import { RecalcButton } from "@/components/app/forecast/RecalcButton";
import { EmptyState } from "@/components/ui/EmptyState";
import { MetricCard } from "@/components/ui/MetricCard";
import { PageHeader } from "@/components/ui/PageHeader";
import { getAppContext } from "@/lib/server/active-store";
import { hasPermission, isUuid, requireStoreAccess } from "@/lib/server/permissions/access";
import { getProductForecast } from "@/lib/server/services/forecast";
import { ANOMALY_LABEL, CONFIDENCE_LABEL, CONFIDENCE_TONE, FLAG_LABEL, INFER_ISSUE_LABEL, outcomeLabel, QUALITY_PART_LABEL, QUALITY_TONE, RISK_LABEL, RISK_TONE, TREND_LABEL } from "@/lib/i18n/forecast";

export const generateMetadata = pageTitle("forecast.forecastDetailsPageTitle");

type Backtest = {
  methodLabel: string;
  folds: number;
  pairs: number;
  mae: number | null;
  rmse: number | null;
  wape: number | null;
  bias: number | null;
  naiveMae: number | null;
  skillVsNaive: number | null;
  intervalMethod: string | null;
};

export default async function ProductForecastPage({ params }: { params: Promise<{ productId: string }> }) {
  const { t, fmt } = await getI18n();
  const { productId } = await params;
  if (!isUuid(productId)) notFound();
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "forecast.read");
  const data = await getProductForecast(access, productId).catch(() => null);
  if (!data) notFound();
  const { product: p, result: r, history, historyQuality: hq, stale, run } = data;
  const canRun = hasPermission(access, "forecast.run");
  const canEdit = hasPermission(access, "product.update");
  const runBtn = canRun ? <RecalcButton storeId={store.id} active={null} /> : undefined;
  const bt = (r?.backtest ?? null) as Backtest | null;
  const q = r?.quality ?? null;
  const inferred = [...(q?.inferred ?? [])].reverse(); // results from before this existed have none
  const rep = r?.replenishment ?? null;
  const fmtPct = (x: number | null) => (x === null ? "—" : `${(x * 100).toFixed(0)}%`);

  return (
    <>
      <Link href="/app/forecast" className="mb-3 inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-ink">
        <ArrowLeft size={14} aria-hidden />{" "}{t("common.demandForecast")}
      </Link>
      <PageHeader
        title={p.name}
        subtitle={t("forecast.unit", { sku: p.sku, baseUnit: fmt.unit(p.baseUnit), value: p.lastCountedAt ? t("forecast.counted", { lastCountedAt: fmt.day(p.lastCountedAt) }) : t("forecast.neverCounted") })}
        meta={r ? <span className={`badge badge-${CONFIDENCE_TONE[r.confidence]}`}>{r.confidence === "NONE" ? t("forecast.noForecastYet") : t("forecast.confidenceOf", { value: t(CONFIDENCE_LABEL[r.confidence] ?? r.confidence).toLowerCase() })}</span> : undefined}
        action={runBtn}
      />

      {stale && run && <p role="status" className="mb-4 text-[13px] text-muted">{t("forecast.thereIsNewerDataSinceThe")}</p>}

      {!r || r.outcome === "NEEDS_INPUT" ? (
        <div className="app-card mb-4">
          <EmptyState icon={LineChart} title={t("forecast.noForecastForThisProductYet")} action={runBtn}>
            {t("forecast.notEnoughDataToForecastStockai")}
          </EmptyState>
        </div>
      ) : (
        <>
          <p className="mb-4 text-[13px] text-muted">{t(outcomeLabel(r.outcome, r.method))} · {fmt.stored(r.methodLabel)}</p>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <MetricCard icon={LineChart} label={t("forecast.averageSalesPerDay")} value={r.dailyMean === null ? "—" : fmt.num(r.dailyMean, 2)} note={r.dailyMean === null ? t("forecast.notEnoughData") : t("forecast.dayNext30Days", { baseUnit: fmt.unit(p.baseUnit) })} />
            <MetricCard icon={Boxes} label={t("common.currentStock")} value={r.onHand === null ? "—" : `${fmt.num(r.onHand, 0)} ${fmt.unit(p.baseUnit)}`} note={r.onHand === null ? t("common.neverCounted") : t("forecast.enoughForDays", { value: r.daysOfSupply === null ? "—" : fmt.num(r.daysOfSupply, 1) })} />
            <MetricCard icon={Target} label={t("common.runsOutOn")} value={fmt.day(r.stockoutDate)} note={r.stockoutDate ? t("forecast.ifNothingArrives") : t("forecast.notKnown")} />
            <MetricCard icon={Target} label={t("common.suggestedOrder")} value={`${fmt.num(r.reorderQty, 0)} ${fmt.unit(p.baseUnit)}`} note={rep?.orderRecommended ? t("forecast.reorderPoint", { reorderPoint: fmt.num(r.reorderPoint, 0) }) : t("forecast.noNeedToOrder")} muted={!rep?.orderRecommended} />
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <section className="app-card min-w-0 p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="card-title">{t("forecast.recordedSalesAndForecast")}</h2>
                <span className={`badge badge-${RISK_TONE[r.risk]}`}>{t(RISK_LABEL[r.risk])}</span>
              </div>
              <p className="mt-1 text-[12px] text-muted">{t("forecast.daysWithoutDataAreLeftBlank", { TREND_LABEL: t(TREND_LABEL) })}</p>
              <div className="mt-4">
                {r.forecast.daily ? (
                  <DemandChart history={history} forecast={r.forecast.daily} low={r.forecast.dailyLow} high={r.forecast.dailyHigh} startDate={r.forecast.startDate} unit={fmt.unit(p.baseUnit)} />
                ) : (
                  <p className="text-[14px] text-muted">{t("forecast.noForecastLineYetTheProduct")}</p>
                )}
              </div>
              {r.forecast.horizons && (
                <dl className="mt-4 grid grid-cols-3 gap-3 text-[13px]">
                  {(["7", "14", "30"] as const).map((h) => {
                    const x = r.forecast.horizons?.[h];
                    return (
                      <div key={h} className="rounded-lg border border-line px-3 py-2">
                        <dt className="text-muted">{t("common.nextDays", { h })}</dt>
                        <dd className="num text-[18px] font-[650]">{x ? fmt.num(x.total, 0) : "—"}</dd>
                        {x && x.low !== null && x.high !== null && <dd className="num text-[12px] text-muted">{t("forecast.about", { low: fmt.num(x.low, 0), high: fmt.num(x.high, 0) })}</dd>}
                      </div>
                    );
                  })}
                </dl>
              )}
            </section>

            <section className="app-card p-4 sm:p-5">
              <h2 className="card-title">{t("forecast.projectedStock")}</h2>
              <div className="mt-4">
                {r.onHand !== null && r.dailyMean !== null && r.dailyMean > 0 ? (
                  <StockPathChart onHand={r.onHand} dailyMean={r.dailyMean} reorderPoint={r.reorderPoint} unit={fmt.unit(p.baseUnit)} />
                ) : (
                  <p className="text-[14px] text-muted">{r.onHand === null ? t("forecast.noStockFigureToDrawThe") : t("forecast.noSalesAreExpectedSoStock")}</p>
                )}
              </div>
            </section>
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <section className="app-card p-4 sm:p-5">
              <h2 className="card-title">{t("forecast.whyThisSuggestion")}</h2>
              <ul className="mt-3 list-disc space-y-1.5 pl-5 text-[14px]">
                {r.explanation.reasons.map((x, i) => <li key={i}>{fmt.stored(x)}</li>)}
              </ul>
              <h3 className="mt-5 text-[13px] font-[650] text-muted">{t("forecast.dataUsed")}</h3>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-[13px] text-muted">
                {r.explanation.dataUsed.map((x, i) => <li key={i}>{fmt.stored(x)}</li>)}
              </ul>
              {rep && rep.flags.length > 0 && (
                <>
                  <h3 className="mt-5 text-[13px] font-[650] text-muted">{t("forecast.notes")}</h3>
                  <ul className="mt-2 space-y-1 text-[13px] text-muted">
                    {rep.flags.map((c) => <li key={c}>• {t(FLAG_LABEL[c] ?? c)}</li>)}
                  </ul>
                </>
              )}
              {rep && (
                <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-2 text-[13px]">
                  <dt className="text-muted">{t("common.safetyStock")}</dt><dd className="num text-right">{fmt.num(rep.safetyStock, 0)}</dd>
                  <dt className="text-muted">{t("forecast.demandDuringDeliveryTime")}</dt><dd className="num text-right">{fmt.num(rep.leadTimeDemand, 1)}</dd>
                  <dt className="text-muted">{t("forecast.reorderPoint2")}</dt><dd className="num text-right">{fmt.num(r.reorderPoint, 0)}</dd>
                  <dt className="text-muted">{t("forecast.targetStockLevel")}</dt><dd className="num text-right">{fmt.num(rep.orderUpTo, 0)}</dd>
                  <dt className="text-muted">{t("common.expectedCost")}</dt><dd className="num text-right">{r.expectedCostMinor && r.costCurrency ? fmt.money(r.expectedCostMinor, r.costCurrency) : t("forecast.noUnitPriceYet")}</dd>
                </dl>
              )}
            </section>

            <section className="app-card p-4 sm:p-5">
              <h2 className="card-title">{t("forecast.accuracyFromBacktesting")}</h2>
              <p className="mt-1 text-[12px] text-muted">
                {t("forecast.simulates7DayForecastsOnPast")}
              </p>
              {bt && bt.folds > 0 ? (
                <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-[13px]">
                  <dt className="text-muted">{t("forecast.method")}</dt><dd className="text-right">{fmt.stored(bt.methodLabel)}</dd>
                  <dt className="text-muted">{t("forecast.numberOfTests")}</dt><dd className="num text-right">{t("forecast.dayPairs", { folds: bt.folds, pairs: bt.pairs })}</dd>
                  <dt className="text-muted">{t("forecast.meanAbsoluteErrorMae")}</dt><dd className="num text-right">{fmt.num(bt.mae, 2)}</dd>
                  <dt className="text-muted">{t("forecast.rootMeanSquareErrorRmse")}</dt><dd className="num text-right">{fmt.num(bt.rmse, 2)}</dd>
                  <dt className="text-muted">{t("forecast.errorRelativeToTotalWape")}</dt><dd className="num text-right">{bt.wape === null ? t("forecast.cannotBeMeasuredActualTotal0") : fmtPct(bt.wape)}</dd>
                  <dt className="text-muted">{t("forecast.biasMeansForecastTooHigh")}</dt><dd className="num text-right">{bt.bias === null ? "—" : `${bt.bias >= 0 ? "+" : ""}${fmtPct(bt.bias)}`}</dd>
                  <dt className="text-muted">{t("forecast.maeOfTheSimplestMethodNaive")}</dt><dd className="num text-right">{fmt.num(bt.naiveMae, 2)}</dd>
                  <dt className="text-muted">{t("forecast.comparedWithNaive")}</dt><dd className="num text-right">{bt.skillVsNaive === null ? "—" : `${bt.skillVsNaive >= 0 ? t("forecast.betterBy") : t("forecast.worseBy")}${fmtPct(Math.abs(bt.skillVsNaive))}`}</dd>
                </dl>
              ) : (
                <p className="mt-4 text-[14px] text-muted">{t("forecast.notEnoughDaysToBacktestSo")}</p>
              )}
              {bt?.intervalMethod && <p className="mt-3 text-[12px] text-muted">{t("forecast.estimateRange", { intervalMethod: bt.intervalMethod })}</p>}
            </section>
          </div>

          {q && (
            <section className="app-card mt-4 p-4 sm:p-5">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="card-title">{t("forecast.dataQuality")}</h2>
                <span className={`badge badge-${QUALITY_TONE[q.label] ?? "neutral"}`}>{t("forecast.points", { label: fmt.stored(q.label), score: q.score })}</span>
              </div>
              <dl className="mt-4 grid grid-cols-2 gap-3 text-[13px] sm:grid-cols-4">
                <div><dt className="text-muted">{t("forecast.daysWithSalesData")}</dt><dd className="num text-[16px] font-[650]">{hq.recordedDays}</dd></div>
                <div><dt className="text-muted">{t("forecast.daysWithoutData")}</dt><dd className="num text-[16px] font-[650]">{hq.missingDays}</dd></div>
                <div><dt className="text-muted">{t("forecast.outOfStockDays")}</dt><dd className="num text-[16px] font-[650]">{hq.stockoutDays}</dd></div>
                <div><dt className="text-muted">{t("forecast.dataCoverage")}</dt><dd className="num text-[16px] font-[650]">{fmtPct(hq.coverage)}</dd></div>
              </dl>
              {q.components && (
                <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-line-soft pt-4 text-[13px] sm:grid-cols-4">
                  {Object.entries(QUALITY_PART_LABEL).map(([k, label]) => (
                    <div key={k}><dt className="text-muted">{t(label)}</dt><dd className="num text-[16px] font-[650]">{fmtPct(q.components![k] ?? null)}</dd></div>
                  ))}
                </dl>
              )}
              {q.anomalies.length > 0 ? (
                <ul className="mt-4 space-y-2 text-[13px]">
                  {q.anomalies.map((a, i) => (
                    <li key={i} className="rounded-lg border border-line px-3 py-2">
                      <span className="font-[600]">{t(ANOMALY_LABEL[a.code] ?? a.code)}.</span> <span className="text-muted">{fmt.stored(a.text)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-4 text-[13px] text-muted">{t("forecast.nothingUnusualFound")}</p>
              )}
              <p className="mt-3 text-[12px] text-subtle">{t("forecast.forecastConfidence", { value: t(CONFIDENCE_LABEL[r.confidence] ?? r.confidence) })}</p>
            </section>
          )}
        </>
      )}

      {inferred.length > 0 && (
        <section className="app-card mt-4 overflow-hidden" data-testid="inferred-sales">
          <div className="p-4 sm:p-5">
            <h2 className="card-title">{t("forecast.inferredTitle")}</h2>
            <p className="mt-1 text-[13px] text-muted">{t("forecast.inferredExplain")}</p>
          </div>
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t("forecast.inferredPeriod")}</th>
                  <th className="is-num">{t("forecast.inferredOpening")}</th>
                  <th className="is-num">{t("forecast.inferredIn")}</th>
                  <th className="is-num">{t("forecast.inferredOut")}</th>
                  <th className="is-num">{t("forecast.inferredClosing")}</th>
                  <th className="is-num">{t("forecast.inferredRecorded")}</th>
                  <th className="is-num">{t("forecast.inferredQty")}</th>
                </tr>
              </thead>
              <tbody>
                {inferred.map((x) => (
                  <tr key={x.countId}>
                    <td className="whitespace-nowrap">{fmt.day(x.from)} – {fmt.day(x.to)}</td>
                    <td className="is-num num">{fmt.qty(x.opening)}</td>
                    <td className="is-num num">{fmt.qty(x.received + x.customerReturns)}</td>
                    <td className="is-num num">{fmt.qty(x.supplierReturns + x.shrinkage)}</td>
                    <td className="is-num num">{fmt.qty(x.closing)}</td>
                    <td className="is-num num">{fmt.qty(x.recordedQty)}</td>
                    <td className="is-num">
                      {x.issue ? <span className="text-[12px] text-muted">{t(INFER_ISSUE_LABEL[x.issue] ?? x.issue)}</span> : <span className="num">{fmt.qty(x.inferredQty)}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="app-card mt-4 p-4 sm:p-5">
        <h2 className="card-title">{t("forecast.settingsForSuggestions")}</h2>
        <p className="mt-1 text-[13px] text-muted">
          {t("forecast.stockaiCannotLearnTheseNumbersFrom", { value: canEdit ? "" : t("forecast.youDoNotHavePermissionTo") })}
        </p>
        <div className="mt-4">
          {canEdit ? (
            <ProductSettingsForm
              storeId={store.id}
              settings={{ id: p.id, version: p.version, leadDays: p.leadDays, safetyStock: p.safetyStock, moq: p.moq, reviewDays: p.reviewDays, minQty: p.minQty, maxQty: p.maxQty }}
            />
          ) : (
            <dl className="grid grid-cols-2 gap-3 text-[13px] sm:grid-cols-4">
              <div><dt className="text-muted">{t("forecast.deliveryTime")}</dt><dd className="num">{t("common.days", { leadDays: p.leadDays })}</dd></div>
              <div><dt className="text-muted">{t("common.safetyStock")}</dt><dd className="num">{p.safetyStock}</dd></div>
              <div><dt className="text-muted">{t("forecast.minimumOrder")}</dt><dd className="num">{p.moq ?? "—"}</dd></div>
              <div><dt className="text-muted">{t("forecast.minStockField")}</dt><dd className="num">{p.minQty ?? "—"}</dd></div>
              <div><dt className="text-muted">{t("forecast.maxStockField")}</dt><dd className="num">{p.maxQty ?? "—"}</dd></div>
              <div><dt className="text-muted">{t("forecast.orderingCycle")}</dt><dd className="num">{t("forecast.days", { reviewDays: p.reviewDays })}</dd></div>
            </dl>
          )}
        </div>
      </section>

      <p className="mt-4 text-[12px] text-subtle">
        {t("forecast.invoicesAreNeverCountedAsSales", { value: r ? t("forecast.calculated", { computedAt: fmt.dateTime(r.explanation.computedAt) }) : "" })}
      </p>
    </>
  );
}
