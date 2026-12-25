import { fromMinor, LEGACY_CURRENCY } from "@stockai/shared";
import { addDays, dayRange, type YMD } from "./dates";
import { METHOD_LABEL, specKey, type MethodSpec, type Obs } from "./methods";
import { assessQuality } from "./quality";
import { replenishment, noStockReplenishment, FLAG_TEXT, type ReplenishOut, type RiskCode } from "./replenish";
import { selectMethod, forecastFor, SELECTION, type Confidence, type Selection } from "./select";
import { buildSeries, observations, type SalesRow, type SeriesQuality } from "./series";

/** Every number the engine uses. Stored with each run so results can be explained and reproduced. */
export const ALGORITHM_VERSION = "m2.1.0";
export const PARAMS = {
  algorithmVersion: ALGORITHM_VERSION,
  lookbackDays: 365,
  horizons: [7, 14, 30] as const,
  backtest: { horizon: 7, minTrain: 14, maxFolds: 8 },
  /** model selection: evidence thresholds and the 5% improvement margin (see select.ts) */
  selection: SELECTION,
  sigmaWindowDays: 60,
  serviceZ: 1.645,
  overstockDays: 60,
  staleCountDays: 14,
  deadStockMinDays: 30,
  coldStartMinDays: 7,
} as const;

export type ProductInput = {
  productId: string;
  name: string;
  sku: string;
  baseUnit: string;
  packSize: number;
  /** owner estimate, units per day; null when not entered */
  estimatedDailySales: number | null;
  safetyStock: number;
  leadDays: number;
  reviewDays: number;
  moq: number | null;
  /** null when the product has never been counted (no stock row) */
  onHand: number | null;
  lastCountedAt: YMD | null;
  /** last confirmed invoice price per base unit, minor units of costCurrency; null when no confirmed invoice line */
  unitCostMinor: bigint | null;
  /** the currency of that invoice; the cost is never converted */
  costCurrency: string;
  /** inbound quantity with a reliable status (M3); undefined = no open-order data */
  onOrder?: number;
  /** all sales rows for this product in the lookback window (any source) */
  rows: SalesRow[];
  asOf: YMD;
  /** ledger cross-check: SALE batches compared with their manual daily-sales entries */
  ledger: { checked: number; mismatched: number };
};

export type Outcome = "FORECAST" | "COLD_START" | "NEEDS_INPUT";

export type ProductResult = {
  productId: string;
  outcome: Outcome;
  method: string;
  confidence: Confidence | "NONE";
  dailyMean: number | null;
  risk: RiskCode;
  onHand: number | null;
  daysOfSupply: number | null;
  stockoutDate: YMD | null;
  reorderPoint: number | null;
  orderUpTo: number | null;
  reorderQty: number;
  expectedCostMinor: bigint | null;
  costCurrency: string;
  forecast: {
    startDate: YMD;
    daily: number[] | null;
    dailyLow: number[] | null;
    dailyHigh: number[] | null;
    horizons: Record<"7" | "14" | "30", { total: number; low: number | null; high: number | null }> | null;
  };
  backtest: Record<string, unknown> | null;
  quality: { series: SeriesQuality; score: number; label: string; anomalies: { code: string; text: string }[] };
  replenishment: ReplenishOut;
  explanation: { reasons: string[]; dataUsed: string[]; computedAt: string };
};

const costText = (minor: bigint, currency: string) => (currency === LEGACY_CURRENCY ? `${minor} đ` : `${fromMinor(minor, currency, true)} ${currency}`);
const round3 = (x: number) => Math.round(x * 1000) / 1000;

function stdev(xs: number[]): number | null {
  if (xs.length < 3) return null;
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1));
}

export function analyzeProduct(p: ProductInput): ProductResult {
  const closedThrough = addDays(p.asOf, -1); // today is still open: it is not fitted or counted as missing
  const lookbackStart = addDays(p.asOf, -PARAMS.lookbackDays);
  const { days, quality: series } = buildSeries(p.rows, lookbackStart, closedThrough);
  const obs: Obs[] = observations(days);

  // ---- which forecast applies
  let selection: Selection | null = null;
  let spec: MethodSpec | null = null;
  let outcome: Outcome;
  let confidence: ProductResult["confidence"];
  let method: string;
  if (obs.length > 0) {
    selection = selectMethod({ obs, lastDate: closedThrough, coverage: series.coverage, stockoutShare: series.stockoutShare, params: PARAMS.selection });
    spec = selection.spec;
    outcome = "FORECAST";
    confidence = selection.confidence;
    method = selection.method;
  } else if (p.estimatedDailySales !== null) {
    outcome = "COLD_START";
    confidence = "LOW";
    method = "USER_ESTIMATE";
  } else {
    outcome = "NEEDS_INPUT";
    confidence = "NONE";
    method = "NONE";
  }

  // ---- daily forecast for 30 days
  const startDate = addDays(p.asOf, 1);
  const dates = dayRange(startDate, addDays(p.asOf, 30));
  let daily: number[] | null = null;
  if (outcome === "FORECAST") daily = spec ? forecastFor(spec, obs, p.asOf, 30) : null;
  else if (outcome === "COLD_START") daily = dates.map(() => p.estimatedDailySales!);

  const res = selection?.residualQuantiles ?? null;
  const dailyLow = daily && res && outcome === "FORECAST" ? daily.map((f) => Math.max(0, f + res.q10)) : null;
  const dailyHigh = daily && res && outcome === "FORECAST" ? daily.map((f) => f + res.q90) : null;
  let horizons: ProductResult["forecast"]["horizons"] = null;
  if (daily) {
    const sum = (xs: number[], h: number) => xs.slice(0, h).reduce((a, b) => a + b, 0);
    horizons = {
      "7": { total: round3(sum(daily, 7)), low: dailyLow ? round3(sum(dailyLow, 7)) : null, high: dailyHigh ? round3(sum(dailyHigh, 7)) : null },
      "14": { total: round3(sum(daily, 14)), low: dailyLow ? round3(sum(dailyLow, 14)) : null, high: dailyHigh ? round3(sum(dailyHigh, 14)) : null },
      "30": { total: round3(sum(daily, 30)), low: dailyLow ? round3(sum(dailyLow, 30)) : null, high: dailyHigh ? round3(sum(dailyHigh, 30)) : null },
    };
  }

  // ---- demand level for replenishment
  const mu: number | null = daily ? daily.reduce((a, b) => a + b, 0) / daily.length : null;
  const recent60Start = addDays(closedThrough, -(PARAMS.sigmaWindowDays - 1));
  const last60 = obs.filter((o) => o.date >= recent60Start);
  const sigma = stdev(last60.map((o) => o.y));
  const recent60 = { observedDays: last60.length, qty: last60.reduce((a, o) => a + o.y, 0) };

  const replen: ReplenishOut =
    p.onHand === null
      ? noStockReplenishment(p.leadDays, p.reviewDays)
      : replenishment({
    asOf: p.asOf,
    onHand: p.onHand,
    mu,
    sigma,
    leadDays: p.leadDays,
    reviewDays: p.reviewDays,
    userSafetyStock: p.safetyStock,
    moq: p.moq,
    packSize: p.packSize,
    unitCostMinor: p.unitCostMinor,
    onOrder: p.onOrder,
    lastCountedAt: p.lastCountedAt,
    recent60,
  });

  const quality = assessQuality({ days, series, onHand: p.onHand ?? 0, lastCountedAt: p.lastCountedAt, asOf: p.asOf, ledger: p.ledger });

  // ---- explanation (Vietnamese, rule-generated)
  const reasons: string[] = [];
  const dataUsed: string[] = [];
  if (outcome === "FORECAST" && selection) {
    reasons.push(...selection.reasons);
    reasons.push(`Dự báo trung bình ${round3(mu!)} ${p.baseUnit}/ngày trong 30 ngày tới.`);
    if (p.estimatedDailySales !== null) {
      reasons.push(`Bạn đã nhập ước lượng ${p.estimatedDailySales} ${p.baseUnit}/ngày; dự báo dùng số bán đã ghi nhận, không dùng ước lượng này.`);
    }
    if (selection.chosen) {
      dataUsed.push(`Số bán đã ghi nhận: ${obs.length} ngày (${Object.entries(series.bySource).filter(([, n]) => n > 0).map(([s, n]) => `${s} ${n}`).join(", ")})`);
    }
  } else if (outcome === "COLD_START") {
    reasons.push(`Chưa có ngày bán nào được ghi nhận. Dùng ước lượng ${p.estimatedDailySales} ${p.baseUnit}/ngày bạn nhập, độ tin cậy thấp.`);
    dataUsed.push("Ước lượng bán/ngày bạn nhập ở sản phẩm");
  } else {
    reasons.push("Chưa có số bán nào và chưa có ước lượng. Ghi số bán vài ngày hoặc nhập ước lượng bán/ngày để có dự báo.");
  }
  if (series.missingDays > 0) {
    reasons.push(`${series.missingDays} ngày không có số bán được ghi nhận. Các ngày này không được tính là ngày bán 0.`);
  }
  if (series.zeroDays > 0) dataUsed.push(`Ngày ghi 0 (không bán được): ${series.zeroDays} ngày`);
  if (series.stockoutDays > 0) dataUsed.push(`Ngày hết hàng (không dùng để dự báo): ${series.stockoutDays} ngày`);
  if (p.onHand === null) {
    reasons.push("Chưa có số tồn cho sản phẩm này. Hãy kiểm kê để có đề xuất nhập hàng.");
    dataUsed.push("Tồn kho: chưa có");
  } else {
    reasons.push(`Tồn kho hiện tại ${p.onHand} ${p.baseUnit}${quality.countAgeDays === null ? ", chưa kiểm kê." : `, kiểm kê cách đây ${quality.countAgeDays} ngày.`}`);
    dataUsed.push(`Tồn kho: ${p.onHand} ${p.baseUnit}${p.lastCountedAt ? ` (kiểm kê ${p.lastCountedAt})` : " (chưa kiểm kê)"}`);
  }
  dataUsed.push(`Lead time ${p.leadDays} ngày, chu kỳ nhập ${p.reviewDays} ngày, tồn an toàn ${p.safetyStock} ${p.baseUnit}${p.moq ? `, MOQ ${p.moq}` : ""}`);
  if (replen.reorderPoint !== null) {
    reasons.push(`Điểm đặt hàng ${replen.reorderPoint} ${p.baseUnit} = nhu cầu trong ${p.leadDays} ngày giao hàng + tồn an toàn ${replen.safetyStock}.`);
  }
  if (replen.orderRecommended) {
    const extra = [p.moq ? `đã áp dụng MOQ ${p.moq}` : null, p.packSize > 1 ? `làm tròn theo quy cách ${p.packSize}` : null].filter(Boolean).join(", ");
    reasons.push(`Đề xuất nhập ${replen.reorderQty} ${p.baseUnit} để đạt mức ${replen.orderUpTo}${extra ? ` (${extra})` : ""}.`);
  }
  if (replen.expectedCostMinor !== null) reasons.push(`Chi phí dự kiến theo giá hóa đơn gần nhất: ${costText(replen.expectedCostMinor, p.costCurrency)}.`);
  for (const f of replen.flags) {
    if (FLAG_TEXT[f]) reasons.push(FLAG_TEXT[f]!);
  }
  for (const a of quality.anomalies) reasons.push(a.text);

  return {
    productId: p.productId,
    outcome,
    method,
    confidence,
    dailyMean: outcome === "NEEDS_INPUT" ? null : round3(mu!),
    risk: replen.risk,
    onHand: p.onHand,
    daysOfSupply: replen.daysOfSupply,
    stockoutDate: replen.stockoutDate,
    reorderPoint: replen.reorderPoint,
    orderUpTo: replen.orderUpTo,
    reorderQty: replen.reorderQty,
    expectedCostMinor: replen.expectedCostMinor,
    costCurrency: p.costCurrency,
    forecast: {
      startDate,
      daily: daily ? daily.map(round3) : null,
      dailyLow: dailyLow ? dailyLow.map(round3) : null,
      dailyHigh: dailyHigh ? dailyHigh.map(round3) : null,
      horizons,
    },
    backtest: selection
      ? {
          method: specKey(selection.spec),
          methodLabel: METHOD_LABEL[selection.method],
          folds: selection.chosen?.folds ?? 0,
          pairs: selection.chosen?.pairs.length ?? 0,
          mae: selection.chosen?.mae ?? null,
          rmse: selection.chosen?.rmse ?? null,
          wape: selection.chosen?.wape ?? null,
          bias: selection.chosen?.bias ?? null,
          naiveMae: selection.naiveMae,
          skillVsNaive: selection.skillVsNaive,
          pattern: selection.pattern,
          candidates: selection.candidates,
          intervalMethod: res ? "residual quantiles 10%–90% from backtest" : null,
        }
      : null,
    quality: { series, score: quality.score, label: quality.label, anomalies: quality.anomalies },
    replenishment: replen,
    explanation: { reasons, dataUsed, computedAt: new Date().toISOString() },
  };
}

