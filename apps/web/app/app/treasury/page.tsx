import { Unplug, Wallet } from "lucide-react";
import { ModuleUnavailable } from "@/components/app/ModuleUnavailable";
import { getAppContext } from "@/lib/server/active-store";

export const metadata = { title: "Ngân sách · StockAI" };

export default async function TreasuryPage() {
  const { store } = await getAppContext();
  const arc = store.mode === "ARC_TESTNET";
  return (
    <ModuleUnavailable
      info={{
        title: "Ngân sách",
        icon: Wallet,
        summary: arc ? "Két tiền thử nghiệm trên Arc Testnet và hạn mức chi của trợ lý AI." : "Hạn mức chi tiêu cho việc nhập hàng.",
        milestone: arc ? "Giai đoạn M4–M5" : "Giai đoạn M3",
        capabilities: arc
          ? [
              "Trạng thái ví và thông tin két (vault)",
              "Số dư khả dụng và số tiền đang khóa cho đơn",
              "Hạn mức của trợ lý AI và chính sách chi tiêu",
              "Đóng băng khẩn cấp",
              "Nạp và rút USDC thử nghiệm, có hộp xác nhận rõ số tiền, người nhận, mạng",
              "Link explorer cho từng giao dịch",
            ]
          : ["Chi tiêu theo ngày và theo kỳ", "Hạn mức chi tiêu", "Quyền của trợ lý AI"],
        principles: [
          "VND và USDC thử nghiệm luôn tách riêng, không bao giờ cộng gộp.",
          "USDC trên Arc Testnet là tiền thử nghiệm, không phải tiền thật.",
          "Mọi thao tác tiền đều cần hộp xác nhận ghi rõ số tiền, người nhận và mạng.",
        ],
        notice: arc ? (
          <section className="app-card p-5">
            <div className="flex items-center gap-3">
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-canvas text-subtle ring-1 ring-line-soft">
                <Unplug size={17} />
              </span>
              <div>
                <h3 className="card-title">Chưa kết nối ví</h3>
                <p className="text-[12.5px] text-muted">Arc Testnet · chain 5042002</p>
              </div>
            </div>
            <p className="mt-3 text-[13px] leading-relaxed text-muted">Kết nối ví và két chỉ có từ giai đoạn M4. Hiện chưa có giao dịch nào được gửi.</p>
          </section>
        ) : undefined,
      }}
    />
  );
}
