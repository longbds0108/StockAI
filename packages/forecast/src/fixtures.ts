import { addDays, type YMD } from "./dates";

/**
 * SYNTHETIC demand series for tests and the benchmark. They follow known patterns so the methods can be checked
 * against a known answer. They are NOT store data and must never be shown as real sales.
 */
export const SYNTHETIC_LABEL = "SYNTHETIC — tạo bằng mã để kiểm thử, không phải dữ liệu cửa hàng";

/** Deterministic PRNG (mulberry32): the same seed always gives the same series. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function poisson(lambda: number, u: () => number): number {
  // Knuth's method; fine for the small means used here
  const L = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k += 1;
    p *= u();
  } while (p > L);
  return k - 1;
}

export type Scenario = "STABLE" | "TREND_UP" | "TREND_DOWN" | "WEEKLY" | "INTERMITTENT" | "SPIKY" | "CENSORED_STOCKOUT";

export const SCENARIOS: Scenario[] = ["STABLE", "TREND_UP", "TREND_DOWN", "WEEKLY", "INTERMITTENT", "SPIKY", "CENSORED_STOCKOUT"];

/** Synthetic daily sales for `days` days ending the day before `end`. `stockout` marks censored days. */
export function syntheticSeries(scenario: Scenario, days: number, end: YMD, seed = 7): { date: YMD; y: number; stockout: boolean }[] {
  const u = rng(seed);
  const start = addDays(end, -days);
  return Array.from({ length: days }, (_, i) => {
    const date = addDays(start, i + 1);
    const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
    let lambda = 20;
    switch (scenario) {
      case "TREND_UP": lambda = 8 + (30 * i) / days; break;
      case "TREND_DOWN": lambda = 38 - (30 * i) / days; break;
      case "WEEKLY": lambda = dow === 0 || dow === 6 ? 34 : 12; break;
      case "INTERMITTENT": lambda = u() < 0.15 ? 9 : 0; break;
      case "SPIKY": lambda = u() < 0.05 ? 90 : 14; break;
      default: break;
    }
    let y = scenario === "INTERMITTENT" ? (lambda > 0 ? Math.max(1, poisson(lambda, u)) : 0) : poisson(lambda, u);
    let stockout = false;
    if (scenario === "CENSORED_STOCKOUT" && i > days - 20 && i < days - 10) {
      // shelf empty: the sale count is capped by what was on the shelf
      stockout = true;
      y = Math.min(y, 3);
    }
    return { date, y, stockout };
  });
}
