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
  BELOW_MOQ: "Số lượng thấp hơn mức đặt tối thiểu của nhà cung cấp.",
  DUPLICATE_OPEN_ORDER: "Sản phẩm này đã có đơn đang xử lý. Hãy hoàn tất hoặc hủy đơn cũ trước.",
  QUOTE_EXPIRED: "Báo giá đã hết hạn. Hãy nhập báo giá mới.",
  QUOTE_SUPERSEDED: "Báo giá đã được thay bằng báo giá mới hơn. Hãy tải lại đơn và kiểm tra giá.",
  QUOTE_NOT_CONFIRMED: "Báo giá chưa được xác nhận.",
  APPROVAL_STALE: "Đơn đã thay đổi sau khi bạn xem. Hãy xem lại và duyệt lại.",
  INVALID_TRANSITION: "Thao tác này không áp dụng cho trạng thái hiện tại của đơn.",
  ORDER_NOT_EDITABLE: "Đơn này không còn chỉnh sửa được.",
  CANCEL_HAS_RECEIPTS: "Đơn đã có hàng nhận nên không thể hủy. Hãy đóng đơn và ghi nhận phần thiếu.",
  DUPLICATE_RECEIPT: "Số phiếu giao hàng này đã được ghi nhận.",
  RECEIPT_EXCEEDS_OPEN: "Số lượng nhận vượt quá số còn lại của đơn.",
  LINK_INVALID: "Liên kết không hợp lệ.",
  LINK_EXPIRED: "Liên kết đã hết hạn. Hãy nhờ cửa hàng gửi liên kết mới.",
  LINK_REVOKED: "Liên kết đã bị thu hồi hoặc đã được trả lời.",
  LINK_STALE: "Đơn đã thay đổi sau khi gửi liên kết. Hãy nhờ cửa hàng gửi lại.",
  SERVICE_UNAVAILABLE: "Hệ thống tạm thời gián đoạn. Hãy thử lại sau ít phút.",
  UPLOAD_EXPIRED: "Lượt tải lên đã hết hạn. Hãy chọn lại file.",
  BUSY: "Cửa hàng đang có nhiều cập nhật cùng lúc. Thử lại sau vài giây.",
  INVOICE_MATCHES_ORDER: "Hóa đơn này khớp với đơn nhập đang mở. Gắn hóa đơn vào đơn đó hoặc ghi lý do.",
  INVOICE_SUPPLIER_MISMATCH: "Nhà cung cấp trên hóa đơn không khớp với đơn đã chọn.",
  INVOICE_ALREADY_IN_STOCK: "Hóa đơn này đã cộng kho cho hàng này. Xác nhận phiếu nhập là đã cộng theo hóa đơn để không tính hai lần.",
  CONFIRMATION_EXISTS: "Đơn này đã có xác nhận từ nhà cung cấp.",
  DISPUTE_NOT_ALLOWED: "Chỉ mở tranh chấp khi đơn đã giao hoặc đang giao.",
  DISPUTE_ALREADY_OPEN: "Đơn này đang có một tranh chấp mở.",
  DISPUTE_NOT_OPEN: "Tranh chấp này đã được xử lý.",
  ESCROW_NOT_AVAILABLE: "Ký quỹ on-chain chưa được bật ở giai đoạn này.",
  SUPPLIER_NAME_TAKEN: "Đã có nhà cung cấp với tên này.",
  GONE: "Nội dung này không còn tồn tại.",
  QUOTE_LINE_MISSING: "Dòng báo giá không hợp lệ.",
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
  FILE_TOO_LARGE: "File quá lớn (tối đa 10 MB). Hãy chụp lại hoặc chia nhỏ file.",
  UNSUPPORTED_FILE: "Chỉ nhận ảnh JPG, PNG, WEBP hoặc file PDF.",
  DOCUMENT_DUPLICATE: "File này đã được tải lên trước đó.",
  DUPLICATE_INVOICE: "Hóa đơn cùng nhà cung cấp và số hóa đơn này đã được xác nhận trước đó.",
  DOCUMENT_STATE: "Chứng từ không còn ở bước này. Tải lại trang để xem trạng thái mới.",
  DAILY_SALE_EXISTS: "Số bán của ngày này đã được ghi. StockAI không ghi đè.",
  ARC_ONLY: "Ví chỉ dùng cho cửa hàng demo Arc Testnet.",
  PASSKEY_INVALID: "Không xác minh được passkey. Hãy thử lại và dùng đúng passkey của ví.",
  WALLET_ADDRESS_MISMATCH: "Địa chỉ ví Circle trả về không khớp với passkey. Ví chưa được lưu.",
  UPSTREAM_UNAVAILABLE: "Dịch vụ bên ngoài (Circle hoặc Arc Testnet) tạm thời không phản hồi. Vui lòng thử lại sau.",
  ASSISTANT_UNAVAILABLE: "Trợ lý AI chưa trả lời được. Hãy thử lại sau ít phút.",
  INTERNAL: "Đã có lỗi xảy ra. Vui lòng thử lại.",
};

export const errorText = (code: string) => ERROR_TEXT[code] ?? ERROR_TEXT.INTERNAL!;

export const AUDIT_ACTION_LABEL: Record<string, string> = {
  "assistant.asked": "Hỏi Trợ lý AI",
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
  "document.upload": "Tải chứng từ lên",
  "document.draft_save": "Lưu nháp chứng từ",
  "document.confirm": "Xác nhận chứng từ, nhập kho",
  "document.retry": "Đọc lại chứng từ",
  "document.manual": "Nhập tay chứng từ",
  "document.discard": "Bỏ chứng từ",
  "sales.record": "Ghi số bán trong ngày",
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

export const DOCUMENT_STATUS_LABEL: Record<string, string> = {
  QUEUED: "Đang chờ đọc",
  PROCESSING: "Đang đọc",
  NEEDS_REVIEW: "Cần xem lại",
  FAILED: "Không đọc được",
  CONFIRMED: "Đã nhập kho",
  DISCARDED: "Đã bỏ",
};

export const DOCUMENT_ERROR_LABEL: Record<string, string> = {
  PDF_NO_TEXT: "PDF là bản scan, không có lớp chữ. Hãy chụp ảnh hóa đơn hoặc nhập tay.",
  NO_TEXT: "Không tìm thấy chữ trong ảnh. Hãy chụp lại rõ hơn hoặc nhập tay.",
  TIMEOUT: "Đọc chứng từ quá lâu. Thử lại sau.",
  ENGINE_FAILED: "Bộ đọc chữ gặp lỗi. Thử lại sau.",
  UNSUPPORTED: "Không đọc được loại file này. Hãy nhập tay.",
  STORAGE_UNAVAILABLE: "Kho lưu file đang gián đoạn. Hệ thống sẽ tự đọc lại.",
  FILE_MISSING: "Không tìm thấy file gốc. Hãy tải lại chứng từ.",
  ATTEMPTS_EXHAUSTED: "Đã thử nhiều lần nhưng không đọc được. Hãy nhập tay.",
};

export const FILE_REJECT_LABEL: Record<string, string> = {
  EMPTY: "File trống.",
  TOO_LARGE: "File quá lớn (tối đa 10 MB).",
  UNSUPPORTED_TYPE: "Chỉ nhận ảnh JPG, PNG, WEBP hoặc file PDF.",
  HEIC_UNSUPPORTED: "Ảnh HEIC chưa được hỗ trợ. Trên iPhone, chọn Cài đặt → Camera → Định dạng → Tương thích nhất, hoặc chụp trực tiếp bằng nút Chụp hóa đơn.",
  CORRUPT: "File bị hỏng hoặc không đúng định dạng.",
  TOO_MANY_PAGES: "PDF có quá nhiều trang (tối đa 10).",
  IMAGE_TOO_LARGE: "Ảnh có độ phân giải quá lớn.",
  ENCRYPTED_PDF: "PDF có mật khẩu. Hãy gỡ mật khẩu hoặc chụp ảnh hóa đơn.",
};

export function confidenceTier(c: number): { label: string; tone: "success" | "warning" | "danger" } {
  if (c >= 0.85) return { label: "Cao", tone: "success" };
  if (c >= 0.6) return { label: "Trung bình", tone: "warning" };
  return { label: "Thấp", tone: "danger" };
}

export function formatVnd(minor: string | number | bigint | null | undefined): string {
  if (minor === null || minor === undefined || minor === "") return "—";
  return `${new Intl.NumberFormat("vi-VN").format(BigInt(minor))} ₫`;
}
