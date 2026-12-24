/** Vietnamese UI strings shared by app screens. API codes stay English; the UI maps them here. */
export const ROLE_LABEL = {
  OWNER: "Chủ cửa hàng",
  MANAGER: "Quản lý",
  STAFF: "Nhân viên",
  VIEWER: "Chỉ xem",
} as const;

export const CATEGORY_LABEL = {
  GROCERY: "Tạp hóa / mini-mart",
  PHARMACY: "Nhà thuốc",
  CAFE_BAKERY: "Quán cà phê / tiệm bánh",
  BEAUTY: "Mỹ phẩm",
  STATIONERY: "Văn phòng phẩm",
  HOUSEHOLD: "Đồ gia dụng",
  OTHER: "Khác",
} as const;

export const MODE_LABEL = {
  WEB2_VND: "Cửa hàng (VND)",
  ARC_TESTNET: "Demo Arc Testnet",
} as const;

export const ERROR_TEXT: Record<string, string> = {
  VALIDATION_FAILED: "Vui lòng kiểm tra lại các ô được đánh dấu.",
  UNAUTHENTICATED: "Phiên đăng nhập đã hết. Vui lòng đăng nhập lại.",
  FORBIDDEN: "Bạn không có quyền thực hiện thao tác này.",
  NOT_FOUND: "Không tìm thấy dữ liệu.",
  CSRF_REJECTED: "Yêu cầu bị từ chối vì lý do bảo mật. Hãy tải lại trang.",
  SKU_TAKEN: "Mã SKU này đã được dùng cho sản phẩm khác.",
  BARCODE_TAKEN: "Mã vạch này đã được dùng cho sản phẩm khác.",
  ALREADY_MEMBER: "Người này đã là thành viên của cửa hàng.",
  VERSION_CONFLICT: "Dữ liệu vừa được người khác thay đổi. Hãy tải lại trang rồi thử lại.",
  IDEMPOTENCY_CONFLICT: "Yêu cầu bị trùng. Hãy tải lại trang rồi thử lại.",
  IDEMPOTENCY_IN_PROGRESS: "Yêu cầu trước đang được xử lý, vui lòng đợi giây lát.",
  FEATURE_DISABLED: "Tính năng này chưa được bật trên máy chủ.",
  RATE_LIMITED: "Bạn thao tác quá nhanh, vui lòng thử lại sau.",
  NETWORK: "Không kết nối được máy chủ. Kiểm tra mạng và thử lại.",
  INSUFFICIENT_STOCK: "Không đủ tồn kho cho thao tác này. Hãy kiểm kê lại nếu số tồn chưa đúng.",
  OPENING_EXISTS: "Sản phẩm đã có số tồn. Dùng “Kiểm kê” để sửa số tồn hiện tại.",
  ALREADY_CORRECTED: "Biến động này đã được điều chỉnh trước đó.",
  IMPORT_DUPLICATE: "File này đã được nhập trước đó. StockAI không nhập lại để tránh trùng dữ liệu.",
  IMPORT_INVALID: "File có dòng lỗi. Sửa các dòng được đánh dấu rồi tải lại.",
  FILE_TOO_LARGE: "File quá lớn. Hãy chia nhỏ file rồi nhập từng phần.",
  ARC_ONLY: "Ví chỉ dùng cho cửa hàng demo Arc Testnet.",
  PASSKEY_INVALID: "Không xác minh được passkey. Hãy thử lại và dùng đúng passkey của ví.",
  WALLET_ADDRESS_MISMATCH: "Địa chỉ ví Circle trả về không khớp với passkey. Ví chưa được lưu.",
  UPSTREAM_UNAVAILABLE: "Dịch vụ bên ngoài (Circle hoặc Arc Testnet) tạm thời không phản hồi. Vui lòng thử lại sau.",
  INTERNAL: "Đã có lỗi xảy ra. Vui lòng thử lại.",
};

export const errorText = (code: string) => ERROR_TEXT[code] ?? ERROR_TEXT.INTERNAL!;

export const AUDIT_ACTION_LABEL: Record<string, string> = {
  "store.create": "Tạo cửa hàng",
  "wallet.link": "Liên kết ví chủ cửa hàng",
  "wallet.relink": "Cập nhật ví chủ cửa hàng",
  "store.update": "Sửa thông tin cửa hàng",
  "member.add": "Thêm thành viên",
  "member.reactivate": "Kích hoạt lại thành viên",
  "member.update": "Sửa thành viên",
  "product.create": "Thêm sản phẩm",
  "product.update": "Sửa sản phẩm",
  "inventory.move": "Ghi biến động tồn kho",
  "inventory.count": "Kiểm kê",
  "inventory.correct": "Điều chỉnh biến động tồn kho",
  "import.apply": "Nhập dữ liệu từ file CSV",
};

export const MOVEMENT_LABEL: Record<string, string> = {
  OPENING: "Tồn đầu",
  RECEIPT: "Nhập hàng",
  SALE: "Bán hàng",
  SHRINKAGE: "Hao hụt",
  CUSTOMER_RETURN: "Khách trả",
  SUPPLIER_RETURN: "Trả nhà cung cấp",
  COUNT_ADJUSTMENT: "Kiểm kê",
  CORRECTION: "Điều chỉnh",
};

export const STOCK_STATUS_LABEL = {
  UNKNOWN: "Chưa có số tồn",
  OUT: "Hết hàng",
  LOW: "Sắp hết",
  OK: "Còn hàng",
} as const;

export const formatQty = (n: number) => n.toLocaleString("vi-VN");

export function formatDateTime(iso: string) {
  return new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(iso));
}

export function formatVndString(v: string | null) {
  if (v == null) return "—";
  return `${v.replace(/\B(?=(\d{3})+(?!\d))/g, ".")} ₫`;
}
