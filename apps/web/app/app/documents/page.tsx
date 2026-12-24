import { FileText } from "lucide-react";
import { ModuleUnavailable } from "@/components/app/ModuleUnavailable";

export const metadata = { title: "Chứng từ · StockAI" };

export default function DocumentsPage() {
  return (
    <ModuleUnavailable
      info={{
        title: "Chứng từ",
        icon: FileText,
        summary: "Tải hóa đơn lên, AI đọc thành bản nháp để bạn kiểm tra.",
        milestone: "Giai đoạn M1",
        capabilities: [
          "Kéo thả tệp hoặc chụp bằng camera điện thoại",
          "Thư viện chứng từ và trạng thái xử lý",
          "Màn hình đối chiếu: hóa đơn gốc bên trái, dữ liệu trích xuất bên phải",
          "Đánh dấu các ô có độ tin cậy thấp hoặc bị lệch",
          "Sửa trực tiếp trước khi xác nhận nhập dữ liệu",
        ],
        principles: [
          "Kết quả AI luôn là bản nháp; chỉ thành dữ liệu khi người dùng xác nhận.",
          "Hóa đơn được lưu riêng tư, không đưa vào nhật ký hay blockchain.",
        ],
      }}
    />
  );
}
