import Link from "next/link";
import { ClipboardList } from "lucide-react";
import { CompareForm } from "@/components/app/procurement/CompareForm";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { fmtDay } from "@/components/app/procurement/shared";
import { formatVnd } from "@/lib/i18n/vi";
import { getAppContext } from "@/lib/server/active-store";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { listQuotes } from "@/lib/server/services/quotes";
import { listProducts } from "@/lib/server/services/products";

export const metadata = { title: "Báo giá · StockAI" };

const STATUS: Record<string, { label: string; tone: string }> = {
  DRAFT: { label: "Nháp", tone: "neutral" },
  CONFIRMED: { label: "Đã xác nhận", tone: "success" },
  SUPERSEDED: { label: "Đã thay thế", tone: "warning" },
};

export default async function QuotesPage() {
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "supplier.read");
  const [quotes, products] = await Promise.all([listQuotes(access), listProducts(access, { limit: 200, active: true })]);

  return (
    <>
      <PageHeader title="Báo giá" subtitle="So sánh giá đã xác nhận. Báo giá quá số lượng tối thiểu được gợi ý trước." />
      <section className="app-card mb-6 overflow-hidden">
        {quotes.length === 0 ? (
          <EmptyState icon={ClipboardList} title="Chưa có báo giá" compact>
            Tạo báo giá từ trang chi tiết nhà cung cấp.
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Nhà cung cấp</th>
                  <th>Trạng thái</th>
                  <th>Hạn</th>
                  <th className="text-right">Phí giao</th>
                </tr>
              </thead>
              <tbody>
                {quotes.map((q) => {
                  const st = STATUS[q.status] ?? { label: q.status, tone: "neutral" };
                  return (
                    <tr key={q.id}>
                      <td>
                        <Link href={`/app/suppliers/${q.supplierId}`} className="font-[580] text-primary hover:underline">
                          {q.supplierName ?? "—"}
                        </Link>
                      </td>
                      <td>
                        <span className={`badge badge-${st.tone}`}>{st.label}</span>
                        {q.expired && q.status !== "SUPERSEDED" ? <span className="badge badge-danger ml-2">Hết hạn</span> : null}
                      </td>
                      <td>{fmtDay(q.expiresAt)}</td>
                      <td className="text-right tabular-nums">{formatVnd(q.shippingFeeVnd)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className="app-card p-5">
        <h2 className="mb-4 text-[15px] font-[620]">So sánh báo giá</h2>
        <CompareForm storeId={store.id} products={products.items.map((p) => ({ id: p.id, name: p.name, sku: p.sku, baseUnit: p.baseUnit }))} />
      </section>
    </>
  );
}
