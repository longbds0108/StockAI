import { addDays, dayRange, diffDays, type YMD } from "./dates";
import { forecastDaily, type MethodSpec, type Obs } from "./methods";

/**
 * Rolling-origin backtest. For each origin date, the method sees only observations dated before the origin
 * and is scored on the next `horizon` days. Future values never enter the training data (tested).
 * Days without an observation are skipped in scoring; they are never scored as zero.
 */
export type Pair = { origin: YMD; date: YMD; actual: number; forecast: number };

export type BacktestResult = {
  folds: number;
  pairs: Pair[];
  mae: number | null;
  rmse: number | null;
  /** sum|error| / sum actual; null when total actual demand is 0 */
  wape: number | null;
  /** sum(forecast − actual) / sum actual; positive = over-forecast; null when total actual is 0 */
  bias: number | null;
};

export const BACKTEST_DEFAULTS = { horizon: 7, minTrain: 14, maxFolds: 8 } as const;

export function metrics(pairs: Pair[]): Omit<BacktestResult, "folds" | "pairs"> & { folds?: never } {
  if (pairs.length === 0) return { mae: null, rmse: null, wape: null, bias: null };
  const errs = pairs.map((p) => p.forecast - p.actual);
  const mae = errs.reduce((a, e) => a + Math.abs(e), 0) / pairs.length;
  const rmse = Math.sqrt(errs.reduce((a, e) => a + e * e, 0) / pairs.length);
  const sumActual = pairs.reduce((a, p) => a + p.actual, 0);
  const sumAbs = errs.reduce((a, e) => a + Math.abs(e), 0);
  const sumErr = errs.reduce((a, e) => a + e, 0);
  return {
    mae,
    rmse,
    wape: sumActual > 0 ? sumAbs / sumActual : null,
    bias: sumActual > 0 ? sumErr / sumActual : null,
  };
}

export function backtest(
  spec: MethodSpec,
  obs: Obs[],
  opts: { lastDate: YMD; horizon?: number; minTrain?: number; maxFolds?: number } = { lastDate: "" },
): BacktestResult {
  const horizon = opts.horizon ?? BACKTEST_DEFAULTS.horizon;
  const minTrain = opts.minTrain ?? BACKTEST_DEFAULTS.minTrain;
  const maxFolds = opts.maxFolds ?? BACKTEST_DEFAULTS.maxFolds;
  if (obs.length === 0) return { folds: 0, pairs: [], ...metrics([]) };

  const sorted = [...obs].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const first = sorted[0]!.date;
  const byDate = new Map(sorted.map((o) => [o.date, o.y]));

  // origins are calendar dates: first + minTrain, stepping by the horizon, last `maxFolds` of them
  const origins: YMD[] = [];
  for (let o = addDays(first, minTrain); diffDays(o, opts.lastDate) >= horizon - 1; o = addDays(o, horizon)) origins.push(o);
  const chosen = origins.slice(-maxFolds);

  const pairs: Pair[] = [];
  let folds = 0;
  for (const origin of chosen) {
    const train = sorted.filter((o) => o.date < origin); // strictly before the origin: no leakage
    const dates = dayRange(origin, addDays(origin, horizon - 1));
    const fc = forecastDaily(spec, train, dates);
    if (!fc) continue;
    let foldPairs = 0;
    dates.forEach((d, i) => {
      const actual = byDate.get(d);
      if (actual === undefined) return;
      pairs.push({ origin, date: d, actual, forecast: fc[i]! });
      foldPairs += 1;
    });
    if (foldPairs > 0) folds += 1;
  }
  return { folds, pairs, ...metrics(pairs) };
}
