import { addDays, diffDays, type YMD } from "./dates";
import type { InferIssue, InferredPeriod } from "./infer";
import { observations, type Day, type SeriesQuality } from "./series";

/**
 * Data quality for one product (specification 5.3). A heuristic, not a probability of being right. Four parts, each
 * 0 to 1, weighted and shown with the score:
 *   completeness    30%  share of the days in the window that have a sales figure (an inferred day counts half)
 *   source          25%  how the days were recorded: typed or POS 1, CSV 0.8, inferred 0.5; days on which two sources
 *                        disagree and sales that do not match the stock ledger lower it
 *   reconciliation  25%  share of the recent count periods without an unexplained difference; 0.5 with one count only, 0 without any
 *   recency         20%  1 while the last count is fresh, falling to 0 at four times the limit
 * Every other anomaly takes 5 points off, 20 at most.
 */
export const QUALITY_WEIGHTS = { completeness: 0.3, source: 0.25, reconciliation: 0.25, recency: 0.2 } as const;
const SOURCE_TRUST: Record<string, number> = { MANUAL: 1, POS: 1, CSV: 0.8, INFERRED: 0.5 };
export type AnomalyCode =
  | "SPIKE_UP"
  | "SPIKE_DOWN"
  | "OUTLIER_DAY"
  | "ZERO_STREAK"
  | "HIGH_STOCKOUT"
  | "SOURCE_CONFLICT"
  | "LEDGER_MISMATCH"
  | "STALE_COUNT"
  | "COUNT_NEGATIVE"
  | "COUNT_LOSS"
  | "COUNT_UNUSABLE";

export type Anomaly = { code: AnomalyCode; text: string };

export const STALE_COUNT_DAYS = 14;

/** counts older than this no longer raise a remark */
export const COUNT_REMARK_DAYS = 60;

const UNUSABLE: Partial<Record<InferIssue, string>> = {
  SOLD_OUT: "lúc kiểm kê đã hết hàng nên không biết nhu cầu thật",
  UNCLEAR_ORDER: "ngày giờ của phiếu nhập, trả hoặc hao hụt không khớp với thứ tự ghi sổ",
  TOO_LONG: "hai lần kiểm kê cách nhau quá xa",
  IMPLAUSIBLE: "số suy ra cao bất thường, có thể kiểm kê hoặc phiếu nhập bị sai",
};

export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

export function assessQuality(input: {
  days: Day[];
  series: SeriesQuality;
  onHand: number;
  lastCountedAt: YMD | null;
  asOf: YMD;
  ledger: { checked: number; mismatched: number };
  periods?: InferredPeriod[];
  staleCountDays?: number;
}) {
  const { days, series, onHand, lastCountedAt, asOf, ledger, staleCountDays = STALE_COUNT_DAYS } = input;
  const obs = observations(days);
  const anomalies: Anomaly[] = [];

  // level shift: last 14 observed days against the 28 before them
  const recent = obs.slice(-14);
  const prev = obs.slice(-42, -14);
  if (recent.length === 14 && prev.length >= 14) {
    const rm = recent.reduce((a, o) => a + o.y, 0) / recent.length;
    const pm = prev.reduce((a, o) => a + o.y, 0) / prev.length;
    if (pm >= 3 && rm / pm >= 2) {
      anomalies.push({ code: "SPIKE_UP", text: `Doanh số 14 ngày gần đây gấp ${(rm / pm).toFixed(1)} lần 28 ngày trước. Kiểm tra có nhập trùng hoặc sai số không.` });
    } else if (rm >= 3 && pm / Math.max(rm, 0.001) >= 2.5) {
      anomalies.push({ code: "SPIKE_DOWN", text: `Doanh số 14 ngày gần đây chỉ còn ${(rm / pm).toFixed(1)} lần 28 ngày trước. Có thể hết hàng hoặc thiếu ghi nhận.` });
    }
  }

  // one implausible day in the last 60 observed days
  const last28 = obs.slice(-28).map((o) => o.y);
  const m = last28.length >= 7 ? median(last28) : 0;
  const outlier = obs.slice(-60).find((o) => m > 0 && o.y > Math.max(5 * m, 20));
  if (outlier) {
    anomalies.push({ code: "OUTLIER_DAY", text: `Ngày ${outlier.date} ghi ${outlier.y}, gấp nhiều lần mức thường ngày. Kiểm tra lại số nhập.` });
  }

  // zeros on consecutive calendar days while stock is still on the shelf
  let streak = 0;
  let maxStreak = 0;
  let prevDate: YMD | null = null;
  for (const d of days) {
    if (d.status === "RECORDED" && d.qty === 0 && (prevDate === null || diffDays(prevDate, d.date) === 1)) streak += 1;
    else streak = d.status === "RECORDED" && d.qty === 0 ? 1 : 0;
    maxStreak = Math.max(maxStreak, streak);
    prevDate = d.date;
  }
  if (maxStreak >= 7 && onHand > 0) {
    anomalies.push({ code: "ZERO_STREAK", text: `${maxStreak} ngày liên tiếp ghi 0 trong khi vẫn còn hàng. Có thể đã hết hàng hoặc chưa ghi nhận bán.` });
  }

  if (series.stockoutDays >= 7 && series.stockoutShare >= 0.3) {
    anomalies.push({ code: "HIGH_STOCKOUT", text: `${series.stockoutDays} ngày hết hàng. Số bán các ngày này bị giới hạn bởi tồn kho nên không dùng để dự báo.` });
  }
  if (series.conflicts > 0) {
    anomalies.push({ code: "SOURCE_CONFLICT", text: `${series.conflicts} ngày có hai nguồn số bán khác nhau. Đã ưu tiên Ghi tay > POS > CSV.` });
  }
  if (ledger.mismatched > 0) {
    anomalies.push({ code: "LEDGER_MISMATCH", text: `${ledger.mismatched} lần bán trong sổ kho không khớp số bán đã ghi. Sổ kho được giữ nguyên, số bán không bị cộng lại.` });
  }

  // what the stock counts say about sales nobody recorded; only the newest remark of each kind
  const recentPeriods = (input.periods ?? []).filter((p) => diffDays(p.to, asOf) <= COUNT_REMARK_DAYS);
  const negative = recentPeriods.findLast((p) => p.issue === "NEGATIVE");
  if (negative) {
    anomalies.push({ code: "COUNT_NEGATIVE", text: `Kỳ kiểm kê ${negative.from} đến ${negative.to}: hàng còn nhiều hơn mức có thể ${-negative.difference} đơn vị. Kiểm tra số kiểm kê, phiếu nhập và số bán đã ghi.` });
  }
  const loss = recentPeriods.findLast((p) => p.issue === "UNEXPLAINED");
  if (loss) {
    anomalies.push({ code: "COUNT_LOSS", text: `Kỳ kiểm kê ${loss.from} đến ${loss.to}: thiếu ${loss.difference} đơn vị so với số bán đã ghi. Có thể là hao hụt hoặc bán chưa ghi, nên không tính là số bán.` });
  }
  const unusable = recentPeriods.at(-1);
  const why = unusable?.issue ? UNUSABLE[unusable.issue] : undefined;
  if (unusable && why) {
    anomalies.push({ code: "COUNT_UNUSABLE", text: `Kỳ kiểm kê ${unusable.from} đến ${unusable.to} không dùng để suy ra lượng bán: ${why}.` });
  }

  const countAgeDays = lastCountedAt ? diffDays(lastCountedAt, asOf) : null;
  const staleCount = countAgeDays === null || countAgeDays > staleCountDays;
  if (staleCount) {
    anomalies.push({
      code: "STALE_COUNT",
      text: lastCountedAt ? `Lần kiểm kê gần nhất là ${lastCountedAt}, đã quá ${staleCountDays} ngày.` : "Chưa kiểm kê lần nào. Tồn kho hiện tại chỉ là số trong sổ.",
    });
  }

  const counted = Object.entries(series.bySource).filter(([, n]) => n > 0);
  const countedDays = counted.reduce((a, [, n]) => a + n, 0);
  const trust = countedDays === 0 ? 0 : counted.reduce((a, [s, n]) => a + n * (SOURCE_TRUST[s] ?? 0.5), 0) / countedDays;
  const share = (part: number, whole: number) => (whole > 0 ? Math.min(1, part / whole) : 0);
  const settled = recentPeriods.filter((p) => p.issue !== "NEGATIVE" && p.issue !== "UNEXPLAINED").length;
  const components = {
    completeness: Math.min(1, series.coverage),
    source: trust * (1 - share(series.conflicts, countedDays)) * (1 - share(ledger.mismatched, ledger.checked)),
    reconciliation: countAgeDays === null ? 0 : recentPeriods.length === 0 ? 0.5 : settled / recentPeriods.length,
    recency: countAgeDays === null ? 0 : countAgeDays <= staleCountDays ? 1 : Math.max(0, 1 - (countAgeDays - staleCountDays) / (3 * staleCountDays)),
  };
  // these four already lower a component
  const scored = new Set<AnomalyCode>(["SOURCE_CONFLICT", "LEDGER_MISMATCH", "COUNT_NEGATIVE", "COUNT_LOSS", "STALE_COUNT"]);
  const penalty = Math.min(20, 5 * anomalies.filter((a) => !scored.has(a.code)).length);
  const weighted = (Object.keys(QUALITY_WEIGHTS) as (keyof typeof QUALITY_WEIGHTS)[]).reduce((a, k) => a + QUALITY_WEIGHTS[k] * components[k], 0);
  const score = Math.max(0, Math.round(weighted * 100 - penalty));
  const label = score >= 80 ? "Tốt" : score >= 50 ? "Trung bình" : "Thấp";
  return { score, label, components, anomalies, countAgeDays, staleCount };
}
