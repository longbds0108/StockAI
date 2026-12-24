import { LineChart } from "lucide-react";
import { ModuleUnavailable } from "@/components/app/ModuleUnavailable";

export const metadata = { title: "Dự báo nhu cầu · StockAI" };

export default function ForecastPage() {
  return (
    <ModuleUnavailable
      info={{
        title: "Dự báo nhu cầu",
        icon: LineChart,
        summary: "Dự báo lượng bán và đề xuất số lượng cần nhập.",
        milestone: "Giai đoạn M2",
        capabilities: [
          "Biểu đồ: số bán lịch sử (nét liền) và dự báo (nét đứt) tách biệt",
          "Vị thế tồn kho so với nhu cầu dự kiến",
          "Đề xuất nhập hàng kèm lý do",
          "Chất lượng dữ liệu và độ tin cậy của dự báo",
          "Chế độ khởi đầu lạnh khi chưa có lịch sử bán",
        ],
        principles: [
          "Khi chưa có dữ liệu, StockAI dùng ước lượng bán/ngày bạn nhập ở sản phẩm và ghi rõ đó là ước lượng.",
          "Không hiển thị dự báo hay độ tin cậy khi chưa tính được.",
          "So sánh với phương pháp đơn giản trước khi dùng mô hình phức tạp hơn.",
        ],
        now: { label: "Nhập ước lượng bán/ngày cho sản phẩm", href: "/app/products" },
      }}
    />
  );
}
