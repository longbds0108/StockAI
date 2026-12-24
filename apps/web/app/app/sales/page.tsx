import { ReceiptText } from "lucide-react";
import { ModuleUnavailable } from "@/components/app/ModuleUnavailable";

export const metadata = { title: "Bán hàng · StockAI" };

export default function SalesPage() {
  return (
    <ModuleUnavailable
      info={{
        title: "Bán hàng",
        icon: ReceiptText,
        summary: "Doanh số và lịch sử bán hàng, nhập từ CSV hoặc ghi tay.",
        milestone: "Giai đoạn M1",
        capabilities: [
          "Tổng quan doanh số theo khoảng thời gian",
          "Xu hướng doanh thu",
          "Sản phẩm bán chạy nhất",
          "Lịch sử bán hàng có bộ lọc ngày",
          "Nhập doanh số từ file CSV",
          "Ghi nhận bán hàng thủ công",
        ],
        principles: [
          "Doanh số ghi nhận thực tế và lượng tiêu thụ ước tính từ kiểm kê được hiển thị tách riêng, không trộn lẫn.",
          "Không cần máy POS hay dữ liệu lịch sử để bắt đầu.",
        ],
        now: { label: "Thêm sản phẩm trước", href: "/app/products" },
      }}
    />
  );
}
