import { Package } from "lucide-react";
import { ModuleUnavailable } from "@/components/app/ModuleUnavailable";

export const metadata = { title: "Kho hàng · StockAI" };

export default function InventoryPage() {
  return (
    <ModuleUnavailable
      info={{
        title: "Kho hàng",
        icon: Package,
        summary: "Số tồn thực tế của từng sản phẩm, ghi bằng sổ kho và kiểm kê.",
        milestone: "Giai đoạn M1",
        capabilities: [
          "Bảng tồn kho: tồn hiện tại, tồn khả dụng, điểm đặt hàng lại",
          "Trạng thái: còn hàng, sắp hết, hết hàng, tồn quá nhiều, sắp hết hạn",
          "Kiểm kê nhanh trên điện thoại, quét mã vạch",
          "Lịch sử biến động tồn kho của từng sản phẩm",
          "Nhập số tồn đầu kỳ từ file CSV",
          "Cảnh báo và đề xuất nhập hàng theo sản phẩm",
        ],
        principles: [
          "Tồn kho chỉ thay đổi qua sổ kho (nhập, xuất, kiểm kê), không sửa tay con số.",
          "Mỗi lần kiểm kê được ghi lại kèm người thực hiện và thời gian.",
        ],
        now: { label: "Thêm sản phẩm trước", href: "/app/products" },
      }}
    />
  );
}
