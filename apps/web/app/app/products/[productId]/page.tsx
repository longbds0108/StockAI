import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/app/PageHeader";
import { ProductForm } from "@/components/app/ProductForm";
import { getAppContext } from "@/lib/server/active-store";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { getProduct } from "@/lib/server/services/products";
import { notFound } from "next/navigation";
import { AppError } from "@stockai/shared";

export const metadata = { title: "Sản phẩm · StockAI" };

export default async function ProductPage({ params }: { params: Promise<{ productId: string }> }) {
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
      <Link href="/app/products" className="mb-4 inline-flex items-center gap-1.5 text-[14px] text-muted hover:text-ink">
        <ArrowLeft size={16} /> Sản phẩm
      </Link>
      <PageHeader title={product.name} subtitle={canEdit ? `Phiên bản ${product.version}` : "Bạn chỉ có quyền xem sản phẩm này."} />
      <div className="app-card p-5 sm:p-7">
        <ProductForm key={product.version} storeId={store.id} product={product} canEdit={canEdit} />
      </div>
    </>
  );
}
