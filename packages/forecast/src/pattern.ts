/**
 * Demand pattern from recorded days (zeros included, missing days excluded).
 * ADI = average interval between sales days; intermittent when ADI > 1.32 (Syntetos–Boylan cut-off).
 * CV² = squared coefficient of variation of non-zero sizes; erratic when ≥ 0.49.
 */
export type DemandPattern = {
  adi: number | null;
  cv2: number | null;
  salesDays: number;
  intermittent: boolean;
  erratic: boolean;
  label: string;
};

export function demandPattern(values: number[]): DemandPattern {
  const sizes = values.filter((v) => v > 0);
  if (sizes.length === 0) {
    return { adi: null, cv2: null, salesDays: 0, intermittent: false, erratic: false, label: "Không có ngày bán" };
  }
  const adi = values.length / sizes.length;
  const m = sizes.reduce((a, b) => a + b, 0) / sizes.length;
  const v = sizes.reduce((a, b) => a + (b - m) ** 2, 0) / sizes.length;
  const cv2 = m > 0 ? v / (m * m) : 0;
  const intermittent = adi > 1.32;
  const erratic = cv2 >= 0.49;
  const label = intermittent
    ? erratic ? "Bán gián đoạn, số lượng thất thường" : "Bán gián đoạn"
    : erratic ? "Số bán biến động mạnh" : "Số bán ổn định";
  return { adi, cv2, salesDays: sizes.length, intermittent, erratic, label };
}
