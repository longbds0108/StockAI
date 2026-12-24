import { ClipboardList } from "lucide-react";
import { ModuleUnavailable } from "@/components/app/ModuleUnavailable";

export const metadata = { title: "Đơn nhập hàng · StockAI" };

export default function OrdersPage() {
  return (
    <ModuleUnavailable
      info={{
        title: "Đơn nhập hàng",
        icon: ClipboardList,
        summary: "Tạo, duyệt, gửi và nhận đơn nhập hàng từ nhà cung cấp.",
        milestone: "Giai đoạn M3",
        capabilities: [
          "Danh sách đơn theo trạng thái, từ nháp đến hoàn tất",
          "Dòng thời gian trạng thái của từng đơn",
          "Chi tiết đơn: hàng hóa, số lượng, giá, giao hàng",
          "Trạng thái duyệt và thanh toán",
          "Sao chép tin nhắn Zalo và link đặt hàng cho nhà cung cấp",
          "Nhận hàng từng phần, ghi nhận thanh toán thủ công",
        ],
        principles: [
          "Mỗi nút bấm chỉ hiện khi đơn ở đúng trạng thái cho phép.",
          "Đơn không được đánh dấu đã nhận khi chưa có phiếu nhận hàng.",
        ],
      }}
    />
  );
}
