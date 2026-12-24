// Vietnamese labels for the procurement module (M3). Copy only; rules live in lib/server/procurement.

export const ORDER_STATUS_LABEL: Record<string, string> = {
  DRAFT: "Nháp",
  PENDING_APPROVAL: "Chờ chủ cửa hàng duyệt",
  APPROVED: "Đã duyệt · chờ nhà cung cấp",
  SUPPLIER_CONFIRMED: "Nhà cung cấp đã xác nhận",
  AWAITING_DELIVERY: "Đang chờ giao",
  PARTIALLY_RECEIVED: "Đã nhận một phần",
  NEEDS_REVIEW: "Cần kiểm tra lại",
  RECEIVED: "Đã nhận đủ",
  CLOSED: "Đã đóng",
  REJECTED: "Chủ cửa hàng từ chối",
  CANCELED: "Đã hủy",
};

export const ORDER_STATUS_TONE: Record<string, string> = {
  DRAFT: "neutral",
  PENDING_APPROVAL: "warning",
  APPROVED: "accent",
  SUPPLIER_CONFIRMED: "success",
  AWAITING_DELIVERY: "accent",
  PARTIALLY_RECEIVED: "warning",
  NEEDS_REVIEW: "danger",
  RECEIVED: "success",
  CLOSED: "neutral",
  REJECTED: "danger",
  CANCELED: "danger",
};

export const CONFIRM_SOURCE_LABEL: Record<string, string> = {
  SUPPLIER_LINK: "Nhà cung cấp tự trả lời qua liên kết",
  OWNER_PHONE: "Chủ cửa hàng ghi nhận qua điện thoại hoặc Zalo",
};

export const DISPUTE_REASON_LABEL: Record<string, string> = {
  NOT_DELIVERED: "Chưa giao hàng",
  SHORT_DELIVERY: "Giao thiếu",
  WRONG_ITEM: "Giao sai hàng",
  DAMAGED: "Hàng hỏng",
  LATE: "Giao trễ",
  OTHER: "Khác",
};

export const DISPUTE_STATUS_LABEL: Record<string, string> = { OPEN: "Đang mở", RESOLVED: "Đã xử lý" };

export const PROOF_KIND_LABEL: Record<string, string> = {
  PHOTO: "Ảnh giao hàng",
  TRACKING: "Mã vận đơn",
  DELIVERY_NOTE: "Biên bản giao hàng",
  INVOICE: "Hóa đơn",
  NOTE: "Ghi chú của người nhận",
};

export const TRUST_LABEL: Record<string, string> = {
  SCORED: "Điểm tin cậy",
  INSUFFICIENT_EVIDENCE: "Chưa đủ dữ liệu để chấm điểm",
};

export const CHANNEL_LABEL: Record<string, string> = { PHONE: "Gọi điện", ZALO: "Zalo" };
