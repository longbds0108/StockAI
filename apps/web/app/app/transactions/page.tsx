import { ArrowLeftRight } from "lucide-react";
import { ModuleUnavailable } from "@/components/app/ModuleUnavailable";

export const metadata = { title: "Giao dịch · StockAI" };

export default function TransactionsPage() {
  return (
    <ModuleUnavailable
      info={{
        title: "Giao dịch",
        icon: ArrowLeftRight,
        summary: "Lịch sử thanh toán cho đơn nhập hàng.",
        milestone: "Giai đoạn M3 (VND) và M5 (Arc Testnet)",
        capabilities: [
          "Bảng giao dịch: mã, đơn liên quan, loại, số tiền, tiền tệ, ngày, trạng thái",
          "Trạng thái: chờ xử lý, đã xác nhận, hoàn tất, thất bại, hoàn tiền, cần kiểm tra",
          "Chi tiết giao dịch kèm dòng thời gian",
          "Mã giao dịch và link explorer khi có dữ liệu hợp lệ trên Arc Testnet",
        ],
        principles: [
          "Giao dịch đã gửi chưa phải là hoàn tất; chỉ hoàn tất khi có xác nhận.",
          "Không bao giờ hiển thị mã giao dịch không có thật.",
          "VND và USDC thử nghiệm được ghi riêng, không cộng gộp.",
        ],
      }}
    />
  );
}
