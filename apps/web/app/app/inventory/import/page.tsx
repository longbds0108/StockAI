import Link from "next/link";
import { ArrowLeft, FileSpreadsheet, Lock } from "lucide-react";
import { ImportWizard } from "@/components/app/inventory/ImportWizard";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { getAppContext } from "@/lib/server/active-store";
import { getEnv } from "@/lib/server/env";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { listImportBatches } from "@/lib/server/services/imports";
import { formatDateTime, formatQty } from "@/lib/i18n/vi";

export const metadata = { title: "Nhập từ file CSV · StockAI" };

export default async function ImportPage({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const { actor, store } = await getAppContext();
  const read = await requireStoreAccess(actor, store.id, "store.read");
  const back = (
    <Link href="/app/inventory" className="mb-4 inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-ink">
      <ArrowLeft size={15} /> Kho hàng
    </Link>
  );
  if (!hasPermission(read, "import.run")) {
    return (
      <>
        {back}
        <PageHeader title="Nhập từ file CSV" />
        <div className="app-card">
          <EmptyState icon={Lock} title="Không có quyền nhập dữ liệu">Vai trò của bạn chỉ được xem. Nhờ chủ cửa hàng hoặc quản lý nhập file.</EmptyState>
        </div>
      </>
    );
  }
  const access = await requireStoreAccess(actor, store.id, "import.run");
  const env = getEnv();
  const batches = await listImportBatches(access);
  const initialKind = (await searchParams).kind === "SALES" ? ("SALES" as const) : ("PRODUCTS" as const);
  const canProducts = hasPermission(access, "product.create") && hasPermission(access, "inventory.move");

  return (
    <>
      {back}
      <PageHeader title="Nhập từ file CSV" subtitle="Thêm danh mục sản phẩm kèm tồn đầu, hoặc lịch sử bán theo ngày. Xem trước từng dòng trước khi ghi." />
      <ImportWizard storeId={store.id} maxBytes={env.IMPORT_MAX_BYTES} maxRows={env.IMPORT_MAX_ROWS} canProducts={canProducts} initialKind={initialKind} />

      <section className="app-card mt-5 overflow-hidden">
        <div className="card-head border-b border-line-soft px-5 py-4">
          <h2 className="card-title">Các lần nhập gần đây</h2>
        </div>
        {batches.length === 0 ? (
          <EmptyState icon={FileSpreadsheet} title="Chưa nhập file nào" compact>
            Mỗi lần nhập có mã riêng và không thể nhập lại cùng một file.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-line-soft">
            {batches.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-[13px]">
                <span className="min-w-0 flex-1 truncate font-[560] text-ink">{b.fileName}</span>
                <span className="badge badge-neutral">{b.kind === "PRODUCTS" ? "Sản phẩm" : "Số bán"}</span>
                <span className="text-muted">
                  {formatQty(b.createdCount)} thêm{b.skippedCount ? ` · ${formatQty(b.skippedCount)} bỏ qua` : ""}
                </span>
                <span className="text-[12.5px] text-subtle">{formatDateTime(b.createdAt)}</span>
                <span className="w-full font-mono text-[11px] text-subtle sm:w-auto" title="Mã lần nhập">
                  {b.id.slice(0, 8)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
