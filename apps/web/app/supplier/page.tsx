import type { Metadata } from "next";
import { SupplierOrderView } from "@/components/app/procurement/SupplierOrderView";

/**
 * Public confirmation page for a supplier. No account, no app navigation, not indexed, and it sends no referrer.
 * The link is /supplier#<token>. Browsers never send the part after "#", so the token is not in any server or proxy
 * log, and a link preview or crawler that fetches this page gets only an empty shell. The page reads the token in the
 * browser and sends it in a header.
 */
export const metadata: Metadata = {
  title: "Xác nhận đơn hàng · StockAI",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

export default function SupplierConfirmPage() {
  return <SupplierOrderView />;
}
