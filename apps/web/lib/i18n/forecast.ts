/** Vietnamese labels for forecasting. Safe to import from server and client code (no database, no engine). */

export const RISK_LABEL: Record<string, string> = {
  NO_DATA: "Thiếu số liệu",
  STOCKOUT: "Hết hàng",
  DEAD_STOCK: "Tồn chết",
  HIGH: "Nguy cơ cao",
  MEDIUM: "Cần nhập",
  OVERSTOCK: "Tồn quá nhiều",
  OK: "Ổn định",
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

export const CONFIDENCE_LABEL: Record<string, string> = { HIGH: "Cao", MEDIUM: "Trung bình", LOW: "Thấp", NONE: "Chưa có" };
export const CONFIDENCE_TONE: Record<string, "success" | "warning" | "danger" | "neutral"> = {
  HIGH: "success",
  MEDIUM: "warning",
  LOW: "danger",
  NONE: "neutral",
};

export const OUTCOME_LABEL: Record<string, string> = {
  FORECAST: "Từ số bán đã ghi nhận",
  COLD_START: "Từ ước lượng bạn nhập",
  NEEDS_INPUT: "Chưa đủ dữ liệu",
};

export const TREND_LABEL = "Dự báo theo số bán đã ghi nhận, không tính hàng đang về.";

export const FLAG_LABEL: Record<string, string> = {
  NO_OPEN_ORDER_DATA: "Chưa có đơn đang về (sẽ có ở M3), đề xuất chưa trừ hàng đã đặt.",
  STALE_COUNT: "Tồn kho chưa kiểm kê gần đây.",
  NO_SIGMA: "Chưa đủ ngày bán để ước lượng biến động; tồn an toàn theo mức bạn nhập.",
  NO_UNIT_COST: "Chưa có đơn giá từ hóa đơn đã xác nhận nên chưa tính chi phí.",
  NO_STOCK_COUNT: "Chưa có số tồn. Hãy kiểm kê để có đề xuất nhập hàng.",
};

export const SCHEDULE_NOTE = "Tự động tính lại mỗi ngày và khi có số bán, kiểm kê hoặc nhập hàng mới.";

export const ANOMALY_LABEL: Record<string, string> = {
  SPIKE_UP: "Tăng bất thường",
  SPIKE_DOWN: "Giảm mạnh",
  OUTLIER_DAY: "Ngày bất thường",
  ZERO_STREAK: "Nhiều ngày bằng 0",
  HIGH_STOCKOUT: "Nhiều ngày hết hàng",
  SOURCE_CONFLICT: "Số bán trùng nguồn",
  LEDGER_MISMATCH: "Lệch sổ kho",
  STALE_COUNT: "Chưa kiểm kê",
};

export const QUALITY_TONE: Record<string, "success" | "warning" | "danger"> = { Tốt: "success", "Trung bình": "warning", Thấp: "danger" };

/** Interprets a forecast number honestly; the UI never shows a number without its confidence. */
export function confidenceText(c: string): string {
  return c === "NONE" ? "Chưa có dự báo" : `Độ tin cậy ${CONFIDENCE_LABEL[c]?.toLowerCase() ?? c}`;
}

export const fmtNum = (n: number | null | undefined, digits = 1): string =>
  n === null || n === undefined || !Number.isFinite(n) ? "—" : n.toLocaleString("vi-VN", { maximumFractionDigits: digits });

export const fmtDate = (ymd: string | null | undefined): string => {
  if (!ymd) return "—";
  const [y, m, d] = ymd.split("-");
  return `${d}/${m}/${y}`;
};
