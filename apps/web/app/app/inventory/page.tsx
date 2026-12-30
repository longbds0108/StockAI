import { getI18n, pageTitle } from "@/lib/i18n/server";
import Link from "@/components/ui/Link";
import { AlertTriangle, ChevronRight, ClipboardCheck, FileSpreadsheet, Package, PackagePlus, Plus, Search, SearchX } from "lucide-react";
import { ProductAvatar } from "@/components/app/ProductAvatar";
import { BarcodeLookup } from "@/components/app/inventory/BarcodeLookup";
import { StockCheckNotice } from "@/components/app/inventory/StockCheckNotice";
import { StockActionDrawer } from "@/components/app/inventory/StockActionDrawer";
import { EmptyState } from "@/components/ui/EmptyState";
import { MetricCard } from "@/components/ui/MetricCard";
import { PageHeader } from "@/components/ui/PageHeader";
import { getAppContext } from "@/lib/server/active-store";
import { getDb } from "@/lib/server/db";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { getStockCheck, INVENTORY_FILTERS, listInventory, type InventoryFilter, type InventoryRowDto } from "@/lib/server/services/inventory";
import { STOCK_STATUS_LABEL } from "@/lib/i18n/labels";
import { Glide } from "@/components/ui/Glide";

export const generateMetadata = pageTitle("inventory.inventoryPageTitle");

type SearchParams = { q?: string; filter?: string; barcode?: string };
const FILTER_LABEL: Record<InventoryFilter, string> = {
  all: "common.all",
  out: "common.outOfStock",
  low: "common.lowStock",
  unknown: "common.noStockFigure",
  stale: "inventory.needsCounting",
};

export default async function InventoryPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { t, fmt } = await getI18n();
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "inventory.read");
  const sp = await searchParams;
  const q = sp.q?.trim().slice(0, 120) || undefined;
  const barcode = sp.barcode?.trim().slice(0, 64) || undefined;
  const filter = (INVENTORY_FILTERS as readonly string[]).includes(sp.filter ?? "") ? (sp.filter as InventoryFilter) : "all";
  const db = getDb();
  const [{ items, nextCursor }, productCount, counts] = await Promise.all([
    listInventory(access, { limit: 100, q, filter, barcode }),
    db.product.count({ where: { storeId: access.storeId, active: true } }),
    db.$queryRaw<{ out: number; low: number; unknown: number; stale: number }[]>`
      SELECT COUNT(*) FILTER (WHERE b.on_hand = 0)::int AS out,
             COUNT(*) FILTER (WHERE b.on_hand > 0 AND b.on_hand <= p.safety_stock)::int AS low,
             COUNT(*) FILTER (WHERE b.product_id IS NULL)::int AS unknown,
             COUNT(*) FILTER (WHERE b.last_counted_at IS NULL OR b.last_counted_at < now() - interval '7 days')::int AS stale
        FROM products p LEFT JOIN inventory_balances b ON b.product_id = p.id AND b.store_id = p.store_id
       WHERE p.store_id = ${access.storeId}::uuid AND p.active`,
  ]);
  const c = counts[0] ?? { out: 0, low: 0, unknown: 0, stale: 0 };
  const check = hasPermission(access, "inventory.correct") ? await getStockCheck(access) : null;
  const canMove = hasPermission(access, "inventory.move");
  const canCount = hasPermission(access, "inventory.count");
  const href = (patch: Partial<SearchParams>) => {
    const p = new URLSearchParams();
    const m = { q, filter, ...patch };
    if (m.q) p.set("q", m.q);
    if (m.filter && m.filter !== "all") p.set("filter", m.filter);
    const s = p.toString();
    return s ? `/app/inventory?${s}` : "/app/inventory";
  };

  return (
    <>
      <PageHeader
        title={t("common.inventory")}
        subtitle={t("inventory.actualStockOfEachProductFrom")}
        action={
          hasPermission(access, "import.run") ? (
            <Link href="/app/inventory/import" className="btn btn-ghost btn-sm">
              <FileSpreadsheet size={16} />{" "}{t("common.importFromCsv")}
            </Link>
          ) : undefined
        }
      />

      {check && productCount > 0 && <StockCheckNotice check={check} />}

      {productCount === 0 ? (
        <div className="app-card">
          <EmptyState icon={Package} title={t("common.noProductsYet")} action={<div className="flex flex-wrap justify-center gap-2"><Link href="/app/products?new=1" className="btn btn-primary btn-sm"><Plus size={16} />{" "}{t("common.addProduct")}</Link>{hasPermission(access, "import.run") && <Link href="/app/inventory/import" className="btn btn-ghost btn-sm"><FileSpreadsheet size={16} />{" "}{t("common.importFromCsv")}</Link>}</div>}>
            {t("inventory.inventoryTracksTheStockOfYour")}
          </EmptyState>
        </div>
      ) : (
        <>
          <section className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label={t("inventory.stockSummary")}>
            <MetricCard label={t("common.outOfStock")} value={fmt.qty(c.out)} note={t("inventory.productsWithZeroStock")} icon={AlertTriangle} />
            <MetricCard label={t("common.lowStock")} value={fmt.qty(c.low)} note={t("common.stockSafetyStock")} icon={Package} />
            <MetricCard label={t("common.noStockFigure")} value={fmt.qty(c.unknown)} note={t("inventory.needAFirstCount")} icon={PackagePlus} />
            <MetricCard label={t("inventory.needsCounting")} value={fmt.qty(c.stale)} note={t("inventory.notCountedIn7Days")} icon={ClipboardCheck} />
          </section>

          <div className="app-card overflow-hidden">
            <div className="flex flex-col gap-3 border-b border-line-soft p-3 sm:p-4 lg:flex-row lg:items-center">
              <form className="relative w-full lg:max-w-xs" role="search">
                <label htmlFor="inv-q" className="sr-only">{t("common.findAProduct")}</label>
                <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-subtle" />
                <input id="inv-q" name="q" type="search" defaultValue={q} placeholder={t("common.searchByNameOrSku")} className="input pl-9" />
                {filter !== "all" && <input type="hidden" name="filter" value={filter} />}
              </form>
              <div className="w-full lg:max-w-[220px]">
                <BarcodeLookup defaultValue={barcode} />
              </div>
              <Glide aria-label={t("inventory.filterStock")} className="segmented -mx-1 overflow-x-auto lg:ml-auto">
                {INVENTORY_FILTERS.map((f) => (
                  <Link key={f} href={href({ filter: f })} aria-current={filter === f && !barcode ? "page" : undefined}>
                    {t(FILTER_LABEL[f])}
                  </Link>
                ))}
              </Glide>
            </div>

            {items.length === 0 ? (
              barcode ? (
                <EmptyState
                  icon={SearchX}
                  title={t("inventory.noProductHasBarcode", { barcode })}
                  compact
                  action={
                    <div className="flex flex-wrap justify-center gap-2">
                      {hasPermission(access, "product.create") && (
                        <Link href={`/app/products?new=1&barcode=${encodeURIComponent(barcode)}`} className="btn btn-primary btn-sm"><Plus size={16} />{" "}{t("inventory.createAProductWithThisCode")}</Link>
                      )}
                      <Link href="/app/inventory" className="btn btn-ghost btn-sm">{t("inventory.clearBarcodeSearch")}</Link>
                    </div>
                  }
                >
                  {t("inventory.barcodesAreLookedUpOnlyIn")}
                </EmptyState>
              ) : filter === "unknown" && !q ? (
                <EmptyState icon={ClipboardCheck} title={t("inventory.allCounted")} compact action={<div className="flex flex-wrap justify-center gap-2"><Link href="/app/dashboard" className="btn btn-primary btn-sm">{t("inventory.nextStep")}</Link><Link href="/app/inventory" className="btn btn-ghost btn-sm">{t("inventory.seeAll")}</Link></div>}>
                  {t("inventory.allCountedWhy")}
                </EmptyState>
              ) : (
                <EmptyState icon={SearchX} title={t("inventory.noMatchingProducts")} compact action={<Link href="/app/inventory" className="btn btn-ghost btn-sm">{t("common.clearFilters")}</Link>}>
                  {t("inventory.tryAnotherKeywordOrChangeThe")}
                </EmptyState>
              )
            ) : (
              <>
                <div className="hidden overflow-x-auto lg:block">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>{t("common.products")}</th>
                        <th className="is-num">{t("common.currentStock")}</th>
                        <th className="is-num hidden xl:table-cell">{t("common.safetyStock")}</th>
                        <th>{t("common.status")}</th>
                        <th>{t("inventory.lastCount")}</th>
                        <th className="text-right">{t("common.action")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((i) => (
                        <tr key={i.productId}>
                          <td>
                            <div className="flex items-center gap-3">
                              <ProductAvatar name={i.name} />
                              <div className="min-w-0">
                                <Link href={`/app/inventory/${i.productId}`} className="block truncate text-[13.5px] font-[580] text-ink hover:text-primary-deep">{i.name}</Link>
                                <p className="font-mono text-[11.5px] text-subtle">{i.sku}</p>
                              </div>
                            </div>
                          </td>
                          <td className="is-num whitespace-nowrap">
                            {i.onHand === null ? <span className="text-subtle">—</span> : <span className="num text-[14px] font-[620]">{fmt.qty(i.onHand)}</span>} <span className="text-[12px] text-muted">{fmt.unit(i.baseUnit)}</span>
                          </td>
                          <td className="is-num hidden whitespace-nowrap text-muted xl:table-cell">{fmt.qty(i.safetyStock)}</td>
                          <td><StatusBadge row={i} /></td>
                          <td className="whitespace-nowrap text-[12.5px] text-muted">{i.lastCountedAt ? fmt.dateTime(i.lastCountedAt) : t("inventory.neverCounted")}</td>
                          <td>
                            <RowActions storeId={store.id} row={i} canMove={canMove} canCount={canCount} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <ul className="divide-y divide-line-soft lg:hidden">
                  {items.map((i) => (
                    <li key={i.productId} className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <ProductAvatar name={i.name} size={40} />
                        <Link href={`/app/inventory/${i.productId}`} className="min-w-0 flex-1">
                          <p className="truncate text-[14px] font-[580]">{i.name}</p>
                          <p className="truncate text-[12px] text-muted"><span className="font-mono">{i.sku}</span> · {i.lastCountedAt ? t("inventory.counted2", { lastCountedAt: fmt.dateTime(i.lastCountedAt) }) : t("inventory.neverCounted2")}</p>
                        </Link>
                        <div className="shrink-0 text-right">
                          <p className="num text-[15px] font-[620]"><span>{i.onHand === null ? "—" : fmt.qty(i.onHand)}</span> <span className="text-[11.5px] font-normal text-muted">{fmt.unit(i.baseUnit)}</span></p>
                          <StatusBadge row={i} />
                        </div>
                      </div>
                      <div className="mt-2.5 flex justify-end gap-2">
                        <RowActions storeId={store.id} row={i} canMove={canMove} canCount={canCount} />
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {nextCursor && <p className="border-t border-line-soft px-5 py-3 text-[12.5px] text-muted">{t("common.showingTheFirst100ProductsUse")}</p>}
          </div>
        </>
      )}
    </>
  );
}

async function StatusBadge({ row }: { row: InventoryRowDto }) {
  const { t } = await getI18n();
  const tone = { UNKNOWN: "badge-neutral", OUT: "badge-danger", LOW: "badge-warning", OK: "badge-success" }[row.status];
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <span className={`badge badge-dot ${tone}`}>{t(STOCK_STATUS_LABEL[row.status])}</span>
      {row.stale && row.status !== "UNKNOWN" && <span className="badge badge-neutral" title={t("inventory.notCountedIn7Days2")}>{t("inventory.countNow")}</span>}
    </span>
  );
}

async function RowActions({ storeId, row, canMove, canCount }: { storeId: string; row: InventoryRowDto; canMove: boolean; canCount: boolean }) {
  const { t } = await getI18n();
  const item = { productId: row.productId, name: row.name, sku: row.sku, baseUnit: row.baseUnit, onHand: row.onHand, version: row.version };
  return (
    <div className="flex items-center justify-end gap-1.5">
      <StockActionDrawer storeId={storeId} item={item} mode="count" canMove={canMove} canCount={canCount} trigger={{ label: row.onHand === null ? t("common.firstCount") : t("common.stockCount"), className: "btn btn-ghost btn-sm" }} />
      <StockActionDrawer storeId={storeId} item={item} mode="move" canMove={canMove} canCount={false} trigger={{ label: t("inventory.record"), className: "btn btn-quiet btn-sm" }} />
      <Link href={`/app/inventory/${row.productId}`} className="icon-btn hidden lg:inline-flex" aria-label={t("inventory.historyOf", { name: row.name })}>
        <ChevronRight size={16} />
      </Link>
    </div>
  );
}
