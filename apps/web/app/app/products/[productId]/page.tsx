import { getI18n, pageTitle } from "@/lib/i18n/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, History, Lock, Package, PackagePlus } from "lucide-react";
import { AppError } from "@stockai/shared";
import { ProductAvatar } from "@/components/app/ProductAvatar";
import { ProductForm } from "@/components/app/ProductForm";
import { EmptyState } from "@/components/ui/EmptyState";
import { getAppContext } from "@/lib/server/active-store";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { getProduct } from "@/lib/server/services/products";

export const generateMetadata = pageTitle("common.productsPageTitle");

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
          <section className="app-card">
            <div className="card-head">
              <h2 className="card-title">{t("products.stock")}</h2>
              <span className="badge badge-neutral">{t("common.neverCounted")}</span>
            </div>
            <EmptyState icon={Package} title={t("common.noStockFigure")} compact>
              {t("products.stockIsRecordedByCountsAnd")}
            </EmptyState>
          </section>
          <section className="app-card">
            <div className="card-head">
              <h2 className="card-title">{t("common.reorderSuggestions")}</h2>
            </div>
            <EmptyState icon={PackagePlus} title={t("common.noSuggestionsYet")} compact>
              {t("products.stockFiguresAreNeededToWork")}
            </EmptyState>
          </section>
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
