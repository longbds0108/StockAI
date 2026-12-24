import { backtest, type BacktestResult } from "./backtest";
import { addDays, type YMD } from "./dates";
import { forecastDaily, METHOD_LABEL, seasonalEligible, specKey, type MethodSpec, type Obs } from "./methods";
import { demandPattern, type DemandPattern } from "./pattern";

/**
 * Chooses one method per product from backtests, never from the forecast itself.
 *
 * - fewer than 14 observed days: no backtest is meaningful, use a short moving average, confidence LOW;
 * - 14+ days: every applicable candidate is backtested (rolling origin, 7-day horizon). A candidate is eligible
 *   only with enough evidence (SELECTION.minFolds, SELECTION.minPairs). Among eligible candidates:
 *     1. "equivalent" = MAE within improvementMargin (relative, default 5%) of the best MAE, or within
 *        absoluteTolerance (units/day) of it. This second rule covers MAE at or near 0, where a relative
 *        margin means nothing.
 *     2. the simplest equivalent candidate is chosen (complexity order = candidate list order: Naive, SMA,
 *        WMA, SES, Croston, SBA, Seasonal). A more complex method is chosen only when it beats the simpler
 *        ones by more than the margin.
 *   The 5% default is a starting point chosen by the project, not a value validated on real stores.
 * Confidence is a rule on evidence, not a probability:
 *   HIGH   ≥ 6 backtest folds, ≥ 60 days, coverage ≥ 0.8, stockouts ≤ 30%, MAE ≥ 5% better than Naive
 *   MEDIUM ≥ 3 folds, ≥ 28 days, coverage ≥ 0.6
 *   LOW    everything else
 */
export type Confidence = "HIGH" | "MEDIUM" | "LOW";

export type Candidate = {
  key: string;
  folds: number;
  pairs: number;
  eligible: boolean;
  mae: number | null;
  rmse: number | null;
  wape: number | null;
  bias: number | null;
};

export type Selection = {
  spec: MethodSpec;
  method: MethodSpec["id"];
  confidence: Confidence;
  chosen: BacktestResult | null;
  naiveMae: number | null;
  skillVsNaive: number | null;
  candidates: Candidate[];
  /** keys of the candidates that were equivalent to the best one (includes the chosen method) */
  equivalent: string[];
  /** 10th and 90th percentile of backtest residuals (actual − forecast); null when too few pairs */
  residualQuantiles: { q10: number; q90: number } | null;
  pattern: DemandPattern;
  reasons: string[];
};

export const MIN_BACKTEST_DAYS = 14;

export type SelectionParams = {
  /** a candidate needs at least this many backtest folds (origins) to be eligible */
  minFolds: number;
  /** and at least this many compared days (actual vs forecast pairs) */
  minPairs: number;
  /** relative MAE improvement a more complex method must show over its simpler equivalents */
  improvementMargin: number;
  /** absolute MAE difference (units per day) below which two methods are equivalent; covers MAE ≈ 0 */
  absoluteTolerance: number;
};

export const SELECTION: SelectionParams = { minFolds: 2, minPairs: 14, improvementMargin: 0.05, absoluteTolerance: 0.01 };

export type Scored = { key: string; rank: number; mae: number };

/**
 * Pure choice among scored candidates (all already eligible). rank: lower = simpler.
 * Exported so the rule can be unit-tested with hand-written numbers.
 */
export function chooseMethod<T extends Scored>(scored: T[], params: SelectionParams): { chosen: T; equivalent: T[] } {
  if (scored.length === 0) throw new Error("chooseMethod needs at least one candidate");
  const best = Math.min(...scored.map((s) => s.mae));
  const band = Math.max(best * (1 + params.improvementMargin), best + params.absoluteTolerance);
  const equivalent = scored.filter((s) => s.mae <= band);
  const chosen = equivalent.reduce((a, b) => (b.rank < a.rank ? b : a));
  return { chosen, equivalent };
}

/** A candidate may be chosen only when its backtest has enough folds and compared days. */
export function isEligible(c: { folds: number; pairs: number; mae: number | null }, params: SelectionParams): boolean {
  return c.folds >= params.minFolds && c.pairs >= params.minPairs && c.mae !== null;
}

function quantile(sorted: number[], q: number): number {
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

function candidatesFor(obs: Obs[], pattern: DemandPattern): MethodSpec[] {
  // list order is the complexity order used by chooseMethod
  const list: MethodSpec[] = [
    { id: "NAIVE" },
    { id: "SMA", window: 7 },
    { id: "SMA", window: 14 },
    { id: "SMA", window: 28 },
    { id: "WMA", window: 7 },
    { id: "SES", alpha: 0.3 },
  ];
  if (pattern.intermittent) list.push({ id: "CROSTON", alpha: 0.1 }, { id: "SBA", alpha: 0.1 });
  if (seasonalEligible(obs)) list.push({ id: "SEASONAL_SMA", window: 28 });
  return list;
}

export function selectMethod(input: {
  obs: Obs[];
  lastDate: YMD;
  coverage: number;
  stockoutShare: number;
  params?: SelectionParams;
}): Selection {
  const { obs, lastDate, coverage, stockoutShare } = input;
  const params = input.params ?? SELECTION;
  const pattern = demandPattern(obs.map((o) => o.y));
  const n = obs.length;

  if (n < MIN_BACKTEST_DAYS) {
    const window = Math.max(1, Math.min(n, 7));
    return {
      spec: { id: "SMA", window },
      method: "SMA",
      confidence: "LOW",
      chosen: null,
      naiveMae: null,
      skillVsNaive: null,
      candidates: [],
      equivalent: [],
      residualQuantiles: null,
      pattern,
      reasons: [`Mới có ${n} ngày có số bán, dưới ${MIN_BACKTEST_DAYS} ngày nên chưa kiểm chứng được. Dùng trung bình ${window} ngày, độ tin cậy thấp.`],
    };
  }

  const results = candidatesFor(obs, pattern).map((spec, rank) => ({
    spec,
    rank,
    result: backtest(spec, obs, { lastDate, horizon: 7, minTrain: MIN_BACKTEST_DAYS, maxFolds: 8 }),
  }));
  const candidates: Candidate[] = results.map(({ spec, result }) => ({
    key: specKey(spec),
    folds: result.folds,
    pairs: result.pairs.length,
    eligible: isEligible({ folds: result.folds, pairs: result.pairs.length, mae: result.mae }, params),
    mae: result.mae,
    rmse: result.rmse,
    wape: result.wape,
    bias: result.bias,
  }));
  const naive = results[0]!.result;
  const naiveMae = naive.mae;
  const valid = results.filter(({ result }) => isEligible({ folds: result.folds, pairs: result.pairs.length, mae: result.mae }, params));

  if (valid.length === 0) {
    return {
      spec: { id: "SMA", window: 7 },
      method: "SMA",
      confidence: "LOW",
      chosen: null,
      naiveMae,
      skillVsNaive: null,
      candidates,
      equivalent: [],
      residualQuantiles: null,
      pattern,
      reasons: [
        `Số lần kiểm chứng chưa đủ (cần ít nhất ${params.minFolds} lần và ${params.minPairs} ngày so sánh cho mỗi phương pháp). Dùng trung bình 7 ngày, độ tin cậy thấp.`,
      ],
    };
  }

  const scored = valid.map((v) => ({ key: specKey(v.spec), rank: v.rank, mae: v.result.mae!, item: v }));
  const { chosen: pick, equivalent } = chooseMethod(scored, params);
  const best0 = Math.min(...valid.map((x) => x.result.mae!));
  const bestKey = specKey(valid.find((v) => v.result.mae === best0)!.spec);
  const chosen = pick.item.result;
  const skill = naiveMae !== null && naiveMae > 0 && chosen.mae !== null ? 1 - chosen.mae / naiveMae : null;

  const confidence: Confidence =
    chosen.folds >= 6 && n >= 60 && coverage >= 0.8 && stockoutShare <= 0.3 && skill !== null && skill >= 0.05
      ? "HIGH"
      : chosen.folds >= 3 && n >= 28 && coverage >= 0.6
        ? "MEDIUM"
        : "LOW";

  let residualQuantiles: Selection["residualQuantiles"] = null;
  if (chosen.folds >= 3 && chosen.pairs.length >= 15) {
    const r = chosen.pairs.map((p) => p.actual - p.forecast).sort((a, b) => a - b);
    residualQuantiles = { q10: quantile(r, 0.1), q90: quantile(r, 0.9) };
  }

  const key = pick.key;
  const pct = Math.round(params.improvementMargin * 100);
  const reasons = [
    pick.key === bestKey
      ? `Chọn ${METHOD_LABEL[pick.item.spec.id]} (${key}): sai số kiểm chứng thấp nhất (MAE ${chosen.mae!.toFixed(2)} đơn vị/ngày) trong ${valid.length} phương pháp đủ điều kiện.`
      : `Chọn ${METHOD_LABEL[pick.item.spec.id]} (${key}) vì phương pháp này đơn giản nhất trong nhóm có MAE chênh không quá ${pct}% so với tốt nhất (${best0.toFixed(2)} đơn vị/ngày).`,
    `Kiểm chứng trên ${chosen.folds} lần dự báo quá khứ, ${chosen.pairs.length} ngày so sánh. ${equivalent.length} phương pháp tương đương với phương pháp được chọn.`,
    pattern.label + ".",
  ];
  return {
    spec: pick.item.spec,
    method: pick.item.spec.id,
    confidence,
    chosen,
    naiveMae,
    skillVsNaive: skill,
    candidates,
    equivalent: equivalent.map((e) => e.key),
    residualQuantiles,
    pattern,
    reasons,
  };
}

/** Daily forecast values for the given dates using the selected spec, or null when it cannot be applied. */
export function forecastFor(spec: MethodSpec, obs: Obs[], asOf: YMD, days = 30): number[] | null {
  const dates = Array.from({ length: days }, (_, i) => addDays(asOf, i + 1));
  return forecastDaily(spec, obs, dates);
}
