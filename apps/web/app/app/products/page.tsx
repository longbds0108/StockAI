import { getI18n, pageTitle } from "@/lib/i18n/server";
import Link from "@/components/ui/Link";
import { Boxes, ChevronRight, LayoutGrid, List, Search, SearchX } from "lucide-react";
import { AddProductPanel } from "@/components/app/AddProductPanel";
import { ProductAvatar } from "@/components/app/ProductAvatar";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { getAppContext } from "@/lib/server/active-store";
import { getDb } from "@/lib/server/db";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { listProducts, type ProductDto } from "@/lib/server/services/products";
import { Glide } from "@/components/ui/Glide";

export const generateMetadata = pageTitle("common.productsPageTitle");

type Search = { q?: string; status?: string; view?: string; new?: string; barcode?: string };
const STATUS = [
  { key: "all", label: "common.all" },
  { key: "active", label: "common.active" },
  { key: "inactive", label: "common.inactive" },
] as const;

export default async function ProductsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const { t, fmt } = await getI18n();
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "product.read");
  const sp = await searchParams;
  const q = sp.q?.trim() || undefined;
  const status = STATUS.some((s) => s.key === sp.status) ? sp.status! : "all";
  const view = sp.view === "grid" ? "grid" : "table";
  const [{ items, nextCursor }, total, activeCount] = await Promise.all([
    listProducts(access, { limit: 100, q, active: status === "all" ? undefined : status === "active" }),
    getDb().product.count({ where: { storeId: access.storeId } }),
    getDb().product.count({ where: { storeId: access.storeId, active: true } }),
  ]);
  const canCreate = hasPermission(access, "product.create");
  const href = (patch: Partial<Search>) => {
    const p = new URLSearchParams();
    const merged = { q, status, view, ...patch };
    if (merged.q) p.set("q", merged.q);
    if (merged.status && merged.status !== "all") p.set("status", merged.status);
    if (merged.view === "grid") p.set("view", "grid");
    const s = p.toString();
    return s ? `/app/products?${s}` : "/app/products";
  };
  const filtered = Boolean(q) || status !== "all";

  return (
    <>
      <PageHeader
        title={t("common.products")}
        subtitle={total ? t("products.productsActive", { total, activeCount }) : t("products.productListAndPackSizes")}
        action={canCreate ? <AddProductPanel storeId={store.id} defaultOpen={sp.new === "1"} defaultBarcode={sp.barcode?.trim().slice(0, 64) || undefined} /> : undefined}
      />

      {total === 0 ? (
        <div className="app-card">
          <EmptyState icon={Boxes} title={t("common.noProductsYet")}>
            {canCreate ? t("products.startWithAbout20BestSelling") : t("products.theStoreOwnerOrStaffWill")}
          </EmptyState>
        </div>
      ) : (
        <div className="app-card overflow-hidden">
          {/* Toolbar */}
          <div className="flex flex-col gap-3 border-b border-line-soft p-3 sm:p-4 lg:flex-row lg:items-center">
            <form className="relative w-full lg:max-w-sm" role="search">
              <label htmlFor="q" className="sr-only">{t("common.findAProduct")}</label>
              <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-subtle" />
              <input id="q" name="q" type="search" defaultValue={q} placeholder={t("products.searchByNameSkuOrBarcode")} className="input pl-9" />
              {status !== "all" && <input type="hidden" name="status" value={status} />}
              {view === "grid" && <input type="hidden" name="view" value="grid" />}
            </form>
            <div className="flex items-center justify-between gap-2 lg:ml-auto">
              <Glide aria-label={t("products.filterByStatus")} className="segmented segmented-fill flex-1 lg:flex-none">
                {STATUS.map((s) => (
                  <Link key={s.key} href={href({ status: s.key })} aria-current={status === s.key ? "page" : undefined}>
                    {t(s.label)}
                  </Link>
                ))}
              </Glide>
              <Glide aria-label={t("products.view")} className="segmented">
                <Link href={href({ view: "table" })} aria-current={view === "table" ? "page" : undefined} aria-label={t("products.tableView")}>
                  <List size={16} />
                </Link>
                <Link href={href({ view: "grid" })} aria-current={view === "grid" ? "page" : undefined} aria-label={t("products.gridView")}>
                  <LayoutGrid size={16} />
                </Link>
              </Glide>
            </div>
          </div>

          {items.length === 0 ? (
            <EmptyState icon={SearchX} title={t("products.noProductsFound")} compact action={filtered ? <Link href="/app/products" className="btn btn-ghost btn-sm">{t("common.clearFilters")}</Link> : undefined}>
              {t("products.tryAnotherKeywordOrChangeThe")}
            </EmptyState>
          ) : view === "grid" ? (
            <ul className="grid gap-3 p-3 sm:grid-cols-2 sm:p-4 xl:grid-cols-3 2xl:grid-cols-4">
              {items.map((p) => (
                <li key={p.id}>
                  <Link href={`/app/products/${p.id}`} className="flex h-full flex-col rounded-xl border border-line-soft p-4 transition-[border-color,box-shadow] duration-200 hover:border-line hover:shadow-[var(--shadow-card)]">
                    <div className="flex items-start gap-3">
                      <ProductAvatar name={p.name} size={44} />
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-2 text-[14px] font-[600] leading-snug">{p.name}</p>
                        <p className="mt-0.5 font-mono text-[11.5px] text-subtle">{p.sku}</p>
                      </div>
                    </div>
                    <div className="mt-4 flex items-end justify-between gap-2 border-t border-line-soft pt-3">
                      <div className="text-[12px] text-muted">
                        {t("products.carton", { packSize: p.packSize, baseUnit: fmt.unit(p.baseUnit) })}
                        <br />
                        {t("products.daysDelivery", { leadDays: p.leadDays })}
                      </div>
                      <div className="text-right">
                        <p className="num text-[15px]">{fmt.money(p.priceMinor, p.priceCurrency)}</p>
                        <StatusBadge active={p.active} />
                      </div>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <>
              {/* Desktop table */}
              <div className="hidden overflow-x-auto lg:block">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>{t("common.products")}</th>
                      <th className="hidden xl:table-cell">{t("common.barcode")}</th>
                      <th>{t("products.packSize")}</th>
                      <th className="is-num">{t("common.sellingPrice")}</th>
                      <th className="is-num">{t("products.estimatedSalesDay")}</th>
                      <th>{t("products.delivery")}</th>
                      <th>{t("common.status")}</th>
                      <th className="w-10"><span className="sr-only">{t("products.open")}</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((p) => (
                      <tr key={p.id} className="relative">
                        <td>
                          <div className="flex items-center gap-3">
                            <ProductAvatar name={p.name} />
                            <div className="min-w-0">
                              <Link href={`/app/products/${p.id}`} className="block truncate text-[13.5px] font-[580] text-ink before:absolute before:inset-0 before:content-[''] hover:text-primary-deep">
                                {p.name}
                              </Link>
                              <p className="font-mono text-[11.5px] text-subtle">{p.sku}</p>
                            </div>
                          </div>
                        </td>
                        <td className="hidden font-mono text-[12px] text-muted xl:table-cell">{p.barcode ?? "—"}</td>
                        <td className="whitespace-nowrap text-muted">
                          {t("products.carton", { packSize: p.packSize, baseUnit: fmt.unit(p.baseUnit) })}
                        </td>
                        <td className="is-num whitespace-nowrap font-[600]">{fmt.money(p.priceMinor, p.priceCurrency)}</td>
                        <td className="is-num whitespace-nowrap text-muted">{p.estimatedDailySales ? `${trimDecimal(p.estimatedDailySales)} ${fmt.unit(p.baseUnit)}` : "—"}</td>
                        <td className="whitespace-nowrap text-muted">{t("common.days", { leadDays: p.leadDays })}</td>
                        <td><StatusBadge active={p.active} /></td>
                        <td><ChevronRight size={16} className="text-subtle" /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {/* Mobile / tablet card list */}
              <ul className="divide-y divide-line-soft lg:hidden">
                {items.map((p) => (
                  <li key={p.id}>
                    <MobileRow p={p} />
                  </li>
                ))}
              </ul>
            </>
          )}
          {nextCursor && <p className="border-t border-line-soft px-5 py-3 text-[12.5px] text-muted">{t("common.showingTheFirst100ProductsUse")}</p>}
        </div>
      )}
    </>
  );
}

async function MobileRow({ p }: { p: ProductDto }) {
  const { t, fmt } = await getI18n();
  return (
    <Link href={`/app/products/${p.id}`} className="flex min-h-[64px] items-center gap-3 px-4 py-3 active:bg-canvas">
      <ProductAvatar name={p.name} size={40} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[14px] font-[580]">{p.name}</p>
        <p className="truncate text-[12px] text-muted">
          <span className="font-mono">{p.sku}</span>{" "}{t("products.carton2", { packSize: p.packSize, baseUnit: fmt.unit(p.baseUnit) })}
        </p>
      </div>
      <div className="shrink-0 text-right">
        <p className="num text-[13.5px]">{fmt.money(p.priceMinor, p.priceCurrency)}</p>
        {!p.active && <StatusBadge active={false} />}
      </div>
    </Link>
  );
}

async function StatusBadge({ active }: { active: boolean }) {
  const { t } = await getI18n();
  return active ? <span className="badge badge-success badge-dot">{t("common.active")}</span> : <span className="badge badge-neutral badge-dot">{t("common.inactive")}</span>;
}

const trimDecimal = (s: string) => (s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s).replace(".", ",");
