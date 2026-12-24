import { addDays, diffDays, type YMD } from "./dates";
import { observations, type Day, type SeriesQuality } from "./series";

/**
 * Data quality for one product. The score is a transparent sum, not a model output:
 *   coverage (0–60) + fresh stock count (0 or 20) + 20 minus 5 per anomaly (floored at 0).
 */
export type AnomalyCode =
  | "SPIKE_UP"
  | "SPIKE_DOWN"
  | "OUTLIER_DAY"
  | "ZERO_STREAK"
  | "HIGH_STOCKOUT"
  | "SOURCE_CONFLICT"
  | "LEDGER_MISMATCH"
  | "STALE_COUNT";

export type Anomaly = { code: AnomalyCode; text: string };

export const STALE_COUNT_DAYS = 14;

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
}) {
  const { days, series, onHand, lastCountedAt, asOf, ledger } = input;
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

  const countAgeDays = lastCountedAt ? diffDays(lastCountedAt, asOf) : null;
  const staleCount = countAgeDays === null || countAgeDays > STALE_COUNT_DAYS;
  if (staleCount) {
    anomalies.push({
      code: "STALE_COUNT",
      text: lastCountedAt ? `Lần kiểm kê gần nhất là ${lastCountedAt}, đã quá ${STALE_COUNT_DAYS} ngày.` : "Chưa kiểm kê lần nào. Tồn kho hiện tại chỉ là số trong sổ.",
    });
  }

  const score = Math.round(
    series.coverage * 60 + (staleCount ? 0 : 20) + Math.max(0, 20 - 5 * anomalies.length),
  );
  const label = score >= 80 ? "Tốt" : score >= 50 ? "Trung bình" : "Thấp";
  return { score, label, anomalies, countAgeDays, staleCount };
}
