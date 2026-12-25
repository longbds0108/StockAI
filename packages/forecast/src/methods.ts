import { weekday, type YMD } from "./dates";

/**
 * Demand forecasting methods. Each one sees only the observations it is given (the caller passes history
 * up to the forecast origin) and returns a flat daily value, or a per-weekday value for the seasonal method.
 * They return null when the data cannot support the method; they never invent values.
 */
export type MethodSpec =
  | { id: "NAIVE" }
  | { id: "SMA"; window: number }
  | { id: "WMA"; window: number }
  | { id: "SES"; alpha: number }
  | { id: "CROSTON"; alpha: number }
  | { id: "SBA"; alpha: number }
  | { id: "SEASONAL_SMA"; window: number };

export type Obs = { date: YMD; y: number };

export const METHOD_LABEL: Record<MethodSpec["id"] | "INFERRED_MEAN" | "USER_ESTIMATE" | "NONE", string> = {
  NAIVE: "Naive (lấy số bán gần nhất)",
  SMA: "Trung bình trượt",
  WMA: "Trung bình trượt có trọng số",
  SES: "Làm mượt mũ (SES)",
  CROSTON: "Croston (nhu cầu gián đoạn)",
  SBA: "SBA (Croston hiệu chỉnh)",
  SEASONAL_SMA: "Theo thứ trong tuần",
  INFERRED_MEAN: "Trung bình suy ra từ kiểm kê",
  USER_ESTIMATE: "Ước lượng bán/ngày bạn nhập",
  NONE: "Chưa có phương pháp",
};

/** Stable key used in results and in the backtest table, e.g. "SMA7", "SES0.3". */
export function specKey(spec: MethodSpec): string {
  switch (spec.id) {
    case "SMA":
    case "WMA":
    case "SEASONAL_SMA":
      return `${spec.id}${spec.window}`;
    case "SES":
    case "CROSTON":
    case "SBA":
      return `${spec.id}${spec.alpha}`;
    default:
      return spec.id;
  }
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** Croston: separate smoothing of non-zero sizes (z) and inter-demand intervals (p). Forecast = z / p. */
export function crostonRate(values: number[], alpha: number): number {
  let z: number | null = null;
  let p: number | null = null;
  let gap = 1;
  for (const y of values) {
    if (y > 0) {
      if (z === null || p === null) {
        z = y;
        p = gap;
      } else {
        z = alpha * y + (1 - alpha) * z;
        p = alpha * gap + (1 - alpha) * p;
      }
      gap = 1;
    } else {
      gap += 1;
    }
  }
  if (z === null || p === null) return 0; // no demand observed at all
  return z / p;
}

/** Seasonal method is applicable with 8+ weeks of observations and at least 4 observations per weekday. */
export function seasonalEligible(obs: Obs[]): boolean {
  if (obs.length < 56) return false;
  const count = Array.from({ length: 7 }, () => 0);
  for (const o of obs) count[weekday(o.date)]! += 1;
  return count.every((c) => c >= 4);
}

export function forecastDaily(spec: MethodSpec, obs: Obs[], dates: YMD[]): number[] | null {
  if (obs.length === 0 || dates.length === 0) return null;
  const ys = obs.map((o) => o.y);
  switch (spec.id) {
    case "NAIVE":
      return dates.map(() => ys[ys.length - 1]!);
    case "SMA": {
      const tail = ys.slice(-spec.window);
      return dates.map(() => mean(tail));
    }
    case "WMA": {
      const tail = ys.slice(-spec.window);
      const w = tail.map((_, i) => i + 1); // most recent day has the largest weight
      const level = tail.reduce((acc, y, i) => acc + y * w[i]!, 0) / w.reduce((a, b) => a + b, 0);
      return dates.map(() => level);
    }
    case "SES": {
      let level = ys[0]!;
      for (const y of ys.slice(1)) level = spec.alpha * y + (1 - spec.alpha) * level;
      return dates.map(() => level);
    }
    case "CROSTON":
      return dates.map(() => crostonRate(ys, spec.alpha));
    case "SBA":
      return dates.map(() => crostonRate(ys, spec.alpha) * (1 - spec.alpha / 2));
    case "SEASONAL_SMA": {
      if (!seasonalEligible(obs)) return null;
      const all = mean(ys);
      if (all <= 0) return dates.map(() => 0);
      const sums = Array.from({ length: 7 }, () => ({ s: 0, n: 0 }));
      for (const o of obs) {
        const b = sums[weekday(o.date)]!;
        b.s += o.y;
        b.n += 1;
      }
      const index = sums.map((b) => Math.min(5, b.s / b.n / all));
      const level = mean(ys.slice(-spec.window));
      return dates.map((d) => level * index[weekday(d)]!);
    }
  }
}
