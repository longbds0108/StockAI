import Link from "next/link";
import { CalendarDays, FileSpreadsheet, PackageMinus, ReceiptText, Search, SearchX, TriangleAlert } from "lucide-react";
import { DailySalesEntry } from "@/components/app/sales/DailySalesEntry";
import { EmptyState } from "@/components/ui/EmptyState";
import { MetricCard } from "@/components/ui/MetricCard";
import { PageHeader } from "@/components/ui/PageHeader";
import { getAppContext } from "@/lib/server/active-store";
import { getDb } from "@/lib/server/db";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { storeToday } from "@/lib/server/services/sales";
import { formatQty } from "@/lib/i18n/vi";

export const metadata = { title: "Bán hàng · StockAI" };

const SOURCE_LABEL: Record<string, string> = { CSV: "File CSV", POS: "POS", MANUAL: "Ghi tay", INFERRED: "Suy ra" };
/** Store-local calendar window; kept outside render (time is read once per request). */
function windowFor(timezone: string) {
  const now = Date.now();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(now);
  return {
    since: (days: number) => new Date(new Date(`${today}T00:00:00Z`).getTime() - (days - 1) * 86_400_000),
    weekAgo: new Date(now - 7 * 86_400_000),
  };
}
const day = (d: Date) => new Intl.DateTimeFormat("vi-VN", { timeZone: "UTC", weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" }).format(d);

export default async function SalesPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "inventory.read");
  const q = (await searchParams).q?.trim().slice(0, 120) || undefined;
  const db = getDb();
  // daily_sales.date is a calendar date in the store's own timezone
  const { since, weekAgo } = windowFor(store.timezone);

  const [history, last7, last30, ledger7, rows] = await Promise.all([
    db.dailySale.count({ where: { storeId: access.storeId } }),
    db.dailySale.aggregate({ where: { storeId: access.storeId, date: { gte: since(7) } }, _sum: { qty: true } }),
    db.$queryRaw<{ qty: number; days: number; stockout: number }[]>`
      SELECT COALESCE(SUM(qty), 0)::int AS qty, COUNT(DISTINCT date)::int AS days,
             COUNT(*) FILTER (WHERE stockout_flag)::int AS stockout
        FROM daily_sales WHERE store_id = ${access.storeId}::uuid AND date >= ${since(30)}::date`,
    db.inventoryMovement.aggregate({ where: { storeId: access.storeId, type: "SALE", happenedAt: { gte: weekAgo } }, _sum: { delta: true } }),
    db.dailySale.findMany({
      where: {
        storeId: access.storeId,
        ...(q ? { product: { OR: [{ name: { contains: q, mode: "insensitive" as const } }, { sku: { contains: q, mode: "insensitive" as const } }] } } : {}),
      },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      take: 100,
      select: { id: true, date: true, qty: true, source: true, stockoutFlag: true, provenance: true, product: { select: { id: true, name: true, sku: true, baseUnit: true } } },
    }),
  ]);
  const m30 = last30[0] ?? { qty: 0, days: 0, stockout: 0 };
  const canImport = hasPermission(access, "import.run");
  const canRecord = hasPermission(access, "inventory.move");
  const entryProducts = canRecord
    ? (
        await db.product.findMany({
          where: { storeId: access.storeId, active: true },
          orderBy: { name: "asc" },
          select: { id: true, name: true, sku: true, baseUnit: true, balance: { select: { onHand: true } } },
        })
      ).map((p) => ({ id: p.id, name: p.name, sku: p.sku, baseUnit: p.baseUnit, onHand: p.balance?.onHand ?? null }))
    : [];
  const actions =
    canImport || canRecord ? (
      <div className="flex flex-wrap gap-2">
        {canRecord && entryProducts.length > 0 && <DailySalesEntry storeId={store.id} products={entryProducts} today={storeToday(store.timezone)} />}
        {canImport && (
          <Link href="/app/inventory/import?kind=SALES" className="btn btn-primary btn-sm">
            <FileSpreadsheet size={16} /> Nhập số bán từ CSV
          </Link>
        )}
      </div>
    ) : undefined;

  return (
    <>
      <PageHeader title="Bán hàng" subtitle="Lịch sử số bán theo ngày, dùng cho dự báo. Tách riêng với số trừ kho trong sổ kho." action={history === 0 ? undefined : actions} />

      <section className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Tóm tắt bán hàng">
        <MetricCard icon={ReceiptText} label="Số bán 7 ngày" value={history ? formatQty(last7._sum.qty ?? 0) : "—"} muted={!history} note="từ file CSV và số ghi tay" />
        <MetricCard icon={CalendarDays} label="Ngày có số bán (30 ngày)" value={history ? `${m30.days}/30` : "—"} muted={!history} note={history ? `${formatQty(m30.qty)} đơn vị trong 30 ngày` : "Chưa có lịch sử"} />
        <MetricCard icon={TriangleAlert} label="Ngày hết hàng (30 ngày)" value={history ? formatQty(m30.stockout) : "—"} muted={!history} note="đánh dấu stockout trong file" />
        <MetricCard icon={PackageMinus} label="Bán ghi trong kho 7 ngày" value={formatQty(Math.abs(ledger7._sum.delta ?? 0))} note="dòng “Bán hàng” trong sổ kho" />
      </section>

      <div className="app-card overflow-hidden">
        {history === 0 ? (
          <EmptyState icon={ReceiptText} title="Chưa có lịch sử bán" action={actions}>
            Không có máy POS vẫn dùng được: cuối ngày bấm “Ghi số bán” và nhập số đã bán, hoặc nhập file CSV gồm sku, ngày và số lượng.
          </EmptyState>
        ) : (
          <>
            <div className="border-b border-line-soft p-3 sm:p-4">
              <form className="relative w-full lg:max-w-xs" role="search">
                <label htmlFor="sales-q" className="sr-only">Tìm sản phẩm</label>
                <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-subtle" />
                <input id="sales-q" name="q" type="search" defaultValue={q} placeholder="Tìm theo tên hoặc SKU" className="input pl-9" />
              </form>
            </div>
            {rows.length === 0 ? (
              <EmptyState icon={SearchX} title="Không có dòng phù hợp" compact action={<Link href="/app/sales" className="btn btn-ghost btn-sm">Xóa tìm kiếm</Link>}>
                Thử từ khóa khác.
              </EmptyState>
            ) : (
              <ul className="divide-y divide-line-soft">
                {rows.map((r) => (
                  <li key={r.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                    <span className="w-[92px] shrink-0 text-[12.5px] capitalize text-muted sm:w-[112px]">{day(r.date)}</span>
                    <Link href={`/app/inventory/${r.product.id}`} className="min-w-0 flex-1">
                      <p className="truncate text-[13.5px] font-[560] text-ink">{r.product.name}</p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[11.5px] text-subtle" title={r.provenance}>{r.product.sku}</span>
                        <span className="badge badge-neutral">{SOURCE_LABEL[r.source] ?? r.source}</span>
                        {r.stockoutFlag && <span className="badge badge-warning">Hết hàng</span>}
                      </p>
                    </Link>
                    <span className="w-20 shrink-0 text-right">
                      <span className="num text-[15px] font-[620]">{formatQty(r.qty)}</span> <span className="text-[11.5px] text-muted">{r.product.baseUnit}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {rows.length === 100 && <p className="border-t border-line-soft px-5 py-3 text-[12.5px] text-muted">Hiển thị 100 dòng gần nhất. Dùng ô tìm kiếm để lọc theo sản phẩm.</p>}
          </>
        )}
      </div>
    </>
  );
}
