import { Truck } from "lucide-react";
import { ModuleUnavailable } from "@/components/app/ModuleUnavailable";

export const metadata = { title: "Nhà cung cấp · StockAI" };

export default function SuppliersPage() {
  return (
    <ModuleUnavailable
      info={{
        title: "Nhà cung cấp",
        icon: Truck,
        summary: "Danh bạ nhà cung cấp, báo giá và hiệu suất giao hàng.",
        milestone: "Giai đoạn M3",
        capabilities: [
          "Danh sách nhà cung cấp: liên hệ, ngành hàng, báo giá mới nhất",
          "Thời gian giao hàng và độ tin cậy",
          "Danh mục sản phẩm của từng nhà cung cấp",
          "Lịch sử báo giá và lịch sử mua hàng",
          "So sánh báo giá: giá nhập, thời gian giao, số lượng tối thiểu, tổng chi phí",
        ],
        principles: [
          "Nhà cung cấp không cần có API hay ví blockchain.",
          "Báo giá được xác minh và mỗi lần sửa đều cần duyệt.",
        ],
      }}
    />
  );
}
