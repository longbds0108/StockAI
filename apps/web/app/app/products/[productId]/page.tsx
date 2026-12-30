import { getI18n, pageTitle } from "@/lib/i18n/server";
import Link from "@/components/ui/Link";
import { notFound } from "next/navigation";
import { ArrowLeft, History, Lock, Package, PackagePlus } from "lucide-react";
import { AppError } from "@stockai/shared";
import { ProductAvatar } from "@/components/app/ProductAvatar";
import { ProductForm } from "@/components/app/ProductForm";
import { EmptyState } from "@/components/ui/EmptyState";
import { getAppContext } from "@/lib/server/active-store";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { getProductForecast } from "@/lib/server/services/forecast";
import { getInventoryItem } from "@/lib/server/services/inventory";
import { getProduct } from "@/lib/server/services/products";
import { RISK_LABEL, RISK_TONE } from "@/lib/i18n/forecast";
import { STOCK_STATUS_LABEL } from "@/lib/i18n/labels";

export const generateMetadata = pageTitle("common.productsPageTitle");

const STOCK_TONE = { UNKNOWN: "badge-neutral", OUT: "badge-danger", LOW: "badge-warning", OK: "badge-success" } as const;

export default async function ProductPage({ params }: { params: Promise<{ productId: string }> }) {
  const { t, fmt } = await getI18n();
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "product.read");
  const { productId } = await params;
  const product = await getProduct(access, productId).catch((e) => {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  const canEdit = hasPermission(access, "product.update");
  const [stock, forecast] = await Promise.all([
    hasPermission(access, "inventory.read") ? getInventoryItem(access, productId) : null,
    hasPermission(access, "forecast.read") ? getProductForecast(access, productId) : null,
  ]);
  // without a stock figure the engine asks for one instead of suggesting a quantity
  const suggestion = forecast?.run && forecast.result && forecast.result.outcome !== "NEEDS_INPUT" && forecast.result.onHand !== null ? forecast.result : null;

  return (
    <>
      <Link href="/app/products" className="mb-4 inline-flex min-h-10 items-center gap-1.5 text-[13px] font-[540] text-muted hover:text-ink">
        <ArrowLeft size={16} />{" "}{t("common.products")}
      </Link>

      <div className="mb-6 flex items-start gap-4">
        <ProductAvatar name={product.name} size={52} />
        <div className="min-w-0">
          <h1 className="text-[24px] font-[680] leading-tight tracking-[-0.03em] sm:text-[28px]">{product.name}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[12.5px] text-muted">
            <span className="badge badge-neutral font-mono">{product.sku}</span>
            {product.active ? <span className="badge badge-success badge-dot">{t("common.active")}</span> : <span className="badge badge-neutral badge-dot">{t("common.inactive")}</span>}
            <span>{t("products.version", { version: product.version })}</span>
          </div>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section className="app-card p-5 sm:p-6">
          {!canEdit && (
            <p className="alert-info mb-5">
              <Lock size={15} className="mt-0.5 shrink-0" />{" "}{t("products.youCanOnlyViewThisProduct")}
            </p>
          )}
          <ProductForm key={product.version} storeId={store.id} product={product} canEdit={canEdit} />
        </section>

        <aside className="space-y-5">
          {stock && (
            <section className="app-card" aria-label={t("products.stock")}>
              <div className="card-head">
                <h2 className="card-title">{t("products.stock")}</h2>
                <span className={`badge badge-dot ${STOCK_TONE[stock.status]}`}>{t(STOCK_STATUS_LABEL[stock.status])}</span>
              </div>
              {stock.onHand === null ? (
                <EmptyState icon={Package} title={t("common.noStockFigure")} compact>{t("products.countToStart")}</EmptyState>
              ) : (
                <div className="px-5 pt-4">
                  <p className="num text-[28px] font-[650] leading-tight">{fmt.qty(stock.onHand)} <span className="text-[13px] font-normal text-muted">{fmt.unit(stock.baseUnit)}</span></p>
                  <p className="mt-1 text-[12.5px] text-muted">{stock.lastCountedAt ? t("inventory.counted", { lastCountedAt: fmt.dateTime(stock.lastCountedAt) }) : t("common.neverCounted")}</p>
                </div>
              )}
              <div className="px-5 py-4"><Link href={`/app/inventory/${product.id}`} className="btn btn-ghost btn-sm w-fit">{t("products.openStock")}</Link></div>
            </section>
          )}
          {forecast && (
            <section className="app-card" aria-label={t("common.reorderSuggestions")}>
              <div className="card-head">
                <h2 className="card-title">{t("common.reorderSuggestions")}</h2>
                {suggestion && <span className={`badge badge-${RISK_TONE[suggestion.risk]}`}>{t(RISK_LABEL[suggestion.risk] ?? suggestion.risk)}</span>}
              </div>
              {!suggestion ? (
                <EmptyState icon={PackagePlus} title={t("common.noSuggestionsYet")} compact>{t("products.stockFiguresAreNeededToWork")}</EmptyState>
              ) : (
                <div className="px-5 pt-4">
                  {suggestion.reorderQty > 0
                    ? <p className="num text-[28px] font-[650] leading-tight">{fmt.qty(suggestion.reorderQty)} <span className="text-[13px] font-normal text-muted">{fmt.unit(suggestion.baseUnit)}</span></p>
                    : <p className="text-[15px] font-[620]">{t("forecast.noNeedToOrder")}</p>}
                  <p className="mt-1 text-[12.5px] text-muted">{t("products.suggestionAsOf", { date: fmt.day(forecast.run!.asOf) })}{forecast.stale ? ` · ${t("forecast.thereIsNewerDataSinceThe")}` : ""}</p>
                </div>
              )}
              <div className="px-5 py-4"><Link href={`/app/forecast/${product.id}`} className="btn btn-ghost btn-sm w-fit">{t("products.openForecast")}</Link></div>
            </section>
          )}
          <section className="app-card">
            <div className="card-head">
              <h2 className="card-title flex items-center gap-2">
                <History size={15} className="text-muted" />{" "}{t("products.recordDetails")}
              </h2>
            </div>
            <dl className="space-y-2.5 px-5 py-4 text-[13px]">
              <div className="flex justify-between gap-3">
                <dt className="text-muted">{t("products.created")}</dt>
                <dd className="tabular-nums">{fmt.dateTime(product.createdAt)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted">{t("products.updated")}</dt>
                <dd className="tabular-nums">{fmt.dateTime(product.updatedAt)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted">{t("products.timesEdited")}</dt>
                <dd className="tabular-nums">{product.version - 1}</dd>
              </div>
            </dl>
          </section>
        </aside>
      </div>
    </>
  );
}
