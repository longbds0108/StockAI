import Link from "next/link";
import { Boxes, ChevronRight } from "lucide-react";
import { AddProductPanel } from "@/components/app/AddProductPanel";
import { PageHeader } from "@/components/app/PageHeader";
import { getAppContext } from "@/lib/server/active-store";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { listProducts } from "@/lib/server/services/products";
import { formatVndString } from "@/lib/i18n/vi";

export const metadata = { title: "Sản phẩm · StockAI" };

export default async function ProductsPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "product.read");
  const { q } = await searchParams;
  const { items, nextCursor } = await listProducts(access, { limit: 100, q: q?.trim() || undefined });
  const canCreate = hasPermission(access, "product.create");

  return (
    <>
      <PageHeader
        title="Sản phẩm"
        subtitle="Thông tin sản phẩm và quy cách đóng gói. Số tồn kho sẽ được ghi bằng kiểm kê."
        action={canCreate ? <AddProductPanel storeId={store.id} /> : undefined}
      />
      <form className="mb-4">
        <label htmlFor="q" className="sr-only">Tìm sản phẩm</label>
        <input id="q" name="q" defaultValue={q} placeholder="Tìm theo tên, SKU hoặc mã vạch" className="input max-w-md" />
      </form>

      {items.length === 0 ? (
        <div className="app-card flex flex-col items-center px-6 py-14 text-center">
          <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-blush text-primary"><Boxes size={22} /></span>
          <h2 className="mt-4 text-[17px] font-[620]">{q ? "Không tìm thấy sản phẩm" : "Chưa có sản phẩm"}</h2>
          <p className="mt-1 max-w-sm text-[14px] text-muted">
            {q ? "Thử từ khóa khác." : "Bắt đầu với khoảng 20 sản phẩm bán chạy nhất của cửa hàng."}
          </p>
        </div>
      ) : (
        <div className="app-card overflow-hidden">
          <ul className="divide-y divide-line-soft">
            {items.map((p) => (
              <li key={p.id}>
                <Link href={`/app/products/${p.id}`} className="flex items-center gap-4 px-4 py-3.5 hover:bg-surface/70 sm:px-5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] font-[550] text-ink">
                      {p.name}
                      {!p.active && <span className="badge badge-neutral ml-2">Ngừng bán</span>}
                    </p>
                    <p className="text-[13px] text-muted">
                      {p.sku} · {p.packSize} {p.baseUnit}/thùng · giao {p.leadDays} ngày
                    </p>
                  </div>
                  <span className="hidden text-[14px] tabular-nums text-ink/80 sm:block">{formatVndString(p.priceVnd)}</span>
                  <ChevronRight size={18} className="text-subtle" />
                </Link>
              </li>
            ))}
          </ul>
          {nextCursor && <p className="border-t border-line-soft px-5 py-3 text-[13px] text-muted">Đang hiển thị 100 sản phẩm đầu. Dùng ô tìm kiếm để lọc.</p>}
        </div>
      )}
    </>
  );
}
