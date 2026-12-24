import { ClipboardList } from "lucide-react";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { NewOrderForm, type ConfirmedQuote } from "@/components/app/procurement/NewOrderForm";
import { getAppContext } from "@/lib/server/active-store";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { ymdFromNow } from "@/lib/server/procurement/defaults";
import { getQuote, listQuotes } from "@/lib/server/services/quotes";

export const metadata = { title: "Tạo đơn nhập · StockAI" };

export default async function NewOrderPage() {
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "order.create");
  const confirmed = (await listQuotes(access, { status: "CONFIRMED" })).filter((q) => !q.expired);
  const quotes: ConfirmedQuote[] = [];
  for (const q of confirmed.slice(0, 50)) {
    const full = await getQuote(access, q.id);
    quotes.push({
      id: full.id,
      supplierId: full.supplierId,
      supplierName: full.supplierName ?? "—",
      expiresAt: full.expiresAt,
      lines: full.lines.map((l) => ({
        productId: l.productId,
        productName: l.productName ?? "—",
        sku: l.sku ?? "",
        baseUnit: l.baseUnit ?? "",
        unitPriceVnd: l.unitPriceVnd,
        moqUnits: l.moqUnits,
        leadDays: l.leadDays,
      })),
    });
  }

  return (
    <>
      <PageHeader title="Tạo đơn nhập" subtitle="Đơn được tạo từ báo giá đã xác nhận. Sau khi tạo, bạn gửi chủ cửa hàng duyệt." />
      <section className="app-card p-5">
        {quotes.length === 0 ? (
          <EmptyState icon={ClipboardList} title="Chưa có báo giá đã xác nhận" compact>
            Xác nhận một báo giá (còn hạn) trước khi tạo đơn.
          </EmptyState>
        ) : (
          <NewOrderForm storeId={store.id} quotes={quotes} defaultDate={ymdFromNow(3)} />
        )}
      </section>
    </>
  );
}
