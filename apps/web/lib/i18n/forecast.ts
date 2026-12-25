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

export const TREND_LABEL = "forecast.forecastFromRecordedSalesIncomingGoods";

export const FLAG_LABEL: Record<string, string> = {
  NO_OPEN_ORDER_DATA: "forecast.noIncomingOrdersYetComesIn",
  STALE_COUNT: "forecast.stockWasNotCountedRecently",
  NO_SIGMA: "forecast.notEnoughSalesDaysToEstimate",
  NO_UNIT_COST: "forecast.noUnitPriceFromAConfirmed",
  NO_STOCK_COUNT: "forecast.noStockFigureYetCountStock",
};

export const SCHEDULE_NOTE = "forecast.recalculatedAutomaticallyEveryDayAndAfter";

export const ANOMALY_LABEL: Record<string, string> = {
  SPIKE_UP: "forecast.unusualIncrease",
  SPIKE_DOWN: "forecast.sharpDrop",
  OUTLIER_DAY: "forecast.unusualDay",
  ZERO_STREAK: "forecast.manyZeroDays",
  HIGH_STOCKOUT: "forecast.manyOutOfStockDays",
  SOURCE_CONFLICT: "forecast.salesFromTwoSources",
  LEDGER_MISMATCH: "forecast.doesNotMatchTheLedger",
  STALE_COUNT: "common.neverCounted",
};

export const QUALITY_TONE: Record<string, "success" | "warning" | "danger"> = { Tốt: "success", "Trung bình": "warning", Thấp: "danger" };
