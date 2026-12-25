/** Message keys for forecasting. Safe to import from server and client code (no database, no engine). */

export const RISK_LABEL: Record<string, string> = {
  NO_DATA: "forecast.missingData2",
  STOCKOUT: "common.outOfStock",
  DEAD_STOCK: "common.deadStock",
  HIGH: "forecast.highRisk",
  MEDIUM: "forecast.reorder",
  OVERSTOCK: "forecast.overstocked",
  OK: "forecast.stable",
};

export const RISK_TONE: Record<string, "success" | "warning" | "danger" | "neutral" | "accent"> = {
  NO_DATA: "neutral",
  STOCKOUT: "danger",
  DEAD_STOCK: "neutral",
  HIGH: "danger",
  MEDIUM: "warning",
  OVERSTOCK: "accent",
  OK: "success",
};

/** Higher = more urgent. Used to sort the recommendations and the risk list. */
export const RISK_PRIORITY: Record<string, number> = { STOCKOUT: 0, HIGH: 1, MEDIUM: 2, DEAD_STOCK: 3, OVERSTOCK: 4, NO_DATA: 5, OK: 6 };

export const CONFIDENCE_LABEL: Record<string, string> = { HIGH: "common.high", MEDIUM: "common.medium", LOW: "common.low", NONE: "common.none2" };
export const CONFIDENCE_TONE: Record<string, "success" | "warning" | "danger" | "neutral"> = {
  HIGH: "success",
  MEDIUM: "warning",
  LOW: "danger",
  NONE: "neutral",
};

export const OUTCOME_LABEL: Record<string, string> = {
  FORECAST: "forecast.fromRecordedSales",
  COLD_START: "forecast.fromYourEstimate",
  NEEDS_INPUT: "forecast.notEnoughData2",
};

/** sales estimated from stock counts are never called recorded sales */
export const INFERRED_LABEL = "forecast.fromStockCounts";
export const outcomeLabel = (outcome: string, method: string) => (method === "INFERRED_MEAN" ? INFERRED_LABEL : (OUTCOME_LABEL[outcome] ?? outcome));

export const INFER_ISSUE_LABEL: Record<string, string> = {
  NEGATIVE: "forecast.issueNegative",
  UNEXPLAINED: "forecast.issueUnexplained",
  SOLD_OUT: "forecast.issueSoldOut",
  UNCLEAR_ORDER: "forecast.issueUnclear",
  TOO_LONG: "forecast.issueTooLong",
  IMPLAUSIBLE: "forecast.issueImplausible",
};

export const TREND_LABEL = "forecast.forecastFromRecordedSalesIncomingGoods";

export const FLAG_LABEL: Record<string, string> = {
  NO_OPEN_ORDER_DATA: "forecast.noIncomingOrdersYetComesIn",
  STALE_COUNT: "forecast.stockWasNotCountedRecently",
  NO_SIGMA: "forecast.notEnoughSalesDaysToEstimate",
  NO_UNIT_COST: "forecast.noUnitPriceFromAConfirmed",
  NO_STOCK_COUNT: "forecast.noStockFigureYetCountStock",
  MIN_STOCK: "forecast.flagMinStock",
  MAX_STOCK: "forecast.flagMaxStock",
  ABOVE_MAX: "forecast.flagAboveMax",
};

/** the four parts of the data quality score, with their weights (specification 5.3) */
export const QUALITY_PART_LABEL: Record<string, string> = {
  completeness: "forecast.partCompleteness",
  source: "forecast.partSource",
  reconciliation: "forecast.partReconciliation",
  recency: "forecast.partRecency",
};

export const SCHEDULE_NOTE = "forecast.recalculatedAutomaticallyEveryDayAndAfter";

export const ANOMALY_LABEL: Record<string, string> = {
  SPIKE_UP: "forecast.unusualIncrease",
  SPIKE_DOWN: "forecast.sharpDrop",
  OUTLIER_DAY: "forecast.unusualDay",
  ZERO_STREAK: "forecast.manyZeroDays",
  HIGH_STOCKOUT: "forecast.manyOutOfStockDays",
  SOURCE_CONFLICT: "forecast.salesFromTwoSources",
  COUNT_NEGATIVE: "forecast.countNegative",
  COUNT_LOSS: "forecast.countLoss",
  COUNT_UNUSABLE: "forecast.countUnusable",
  LEDGER_MISMATCH: "forecast.doesNotMatchTheLedger",
  STALE_COUNT: "common.neverCounted",
};

export const QUALITY_TONE: Record<string, "success" | "warning" | "danger"> = { Tốt: "success", "Trung bình": "warning", Thấp: "danger" };

/** does a suggested order fit into what can still be spent, most urgent first */
export const BUDGET_LABEL: Record<string, string> = { FITS: "budget.fits", OVER: "budget.overBadge", UNKNOWN: "budget.unknown" };
export const BUDGET_TONE: Record<string, string> = { FITS: "success", OVER: "warning", UNKNOWN: "neutral" };
