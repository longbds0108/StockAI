import { Bot } from "lucide-react";
import { ModuleUnavailable } from "@/components/app/ModuleUnavailable";

export const metadata = { title: "Trợ lý AI · StockAI" };

export default function AgentPage() {
  return (
    <ModuleUnavailable
      info={{
        title: "Trợ lý AI",
        icon: Bot,
        summary: "Trợ lý kinh doanh tiếng Việt: đề xuất nhập hàng và chờ bạn duyệt.",
        milestone: "Giai đoạn M2 (đề xuất) và M5 (thực thi trên Arc Testnet)",
        capabilities: [
          "Trò chuyện tiếng Việt, câu trả lời ngắn và có thẻ hành động",
          "Đề xuất nhập hàng và lịch sử hoạt động",
          "Mức tự chủ và chính sách chi tiêu",
          "Danh sách chờ duyệt: mọi hành động cần người duyệt",
          "Nút đóng băng khẩn cấp",
        ],
        principles: [
          "Phân biệt rõ “AI đề xuất” và “đã thực hiện”.",
          "AI không tự chi tiền; thanh toán chỉ chạy sau khi chủ cửa hàng duyệt đúng đơn.",
        ],
      }}
    />
  );
}
