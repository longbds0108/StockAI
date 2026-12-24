import Link from "next/link";
import { ChevronRight, FileImage, FileText, Inbox } from "lucide-react";
import { AutoRefresh } from "@/components/app/documents/AutoRefresh";
import { UploadDocument } from "@/components/app/documents/UploadDocument";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { Pagination } from "@/components/ui/Pagination";
import { getAppContext } from "@/lib/server/active-store";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { listDocuments, type DocumentDto } from "@/lib/server/services/documents";
import { confidenceTier, DOCUMENT_STATUS_LABEL, formatDateTime } from "@/lib/i18n/vi";

export const metadata = { title: "Chứng từ · StockAI" };

const STATUS_TONE: Record<string, string> = {
  QUEUED: "badge-neutral",
  PROCESSING: "badge-neutral",
  NEEDS_REVIEW: "badge-warning",
  FAILED: "badge-danger",
  CONFIRMED: "badge-success",
  DISCARDED: "badge-neutral",
};

export default async function DocumentsPage({ searchParams }: { searchParams: Promise<{ cursor?: string }> }) {
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "inventory.read");
  const { cursor } = await searchParams;
  const { items, nextCursor } = await listDocuments(access, { limit: 30, cursor });
  const busy = items.some((d) => d.status === "QUEUED" || d.status === "PROCESSING");

  return (
    <>
      <PageHeader title="Chứng từ" subtitle="Hóa đơn nhập hàng: tải lên hoặc chụp, StockAI đọc thành bản nháp để bạn kiểm tra rồi nhập kho." />
      <AutoRefresh active={busy} />
      {hasPermission(access, "document.upload") && (
        <div className="mb-5">
          <UploadDocument storeId={store.id} />
        </div>
      )}

      <section className="app-card overflow-hidden">
        <div className="card-head border-b border-line-soft px-5 py-4">
          <h2 className="card-title">Chứng từ đã tải</h2>
        </div>
        {items.length === 0 ? (
          <EmptyState icon={Inbox} title="Chưa có chứng từ" compact>
            Chụp hóa đơn khi nhận hàng. StockAI đề xuất sản phẩm và số lượng, bạn xác nhận thì mới cộng vào tồn kho.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-line-soft">
            {items.map((d) => (
              <DocumentRow key={d.id} d={d} />
            ))}
          </ul>
        )}
        <Pagination basePath="/app/documents" nextCursor={nextCursor} isFirst={!cursor} />
      </section>
    </>
  );
}

function DocumentRow({ d }: { d: DocumentDto }) {
  const Icon = d.contentType === "application/pdf" ? FileText : FileImage;
  const lines = d.draft?.data.lines.length ?? 0;
  const tier = d.draft && d.draft.provider !== "manual" ? confidenceTier(d.draft.confidence) : null;
  return (
    <li>
      <Link href={`/app/documents/${d.id}`} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-canvas sm:px-5">
        <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-canvas text-muted ring-1 ring-line-soft">
          <Icon size={17} aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13.5px] font-[580] text-ink">{d.draft?.data.supplierName || d.fileName}</span>
          <span className="block truncate text-[12px] text-muted">
            {formatDateTime(d.createdAt)}
            {d.draft?.data.invoiceNumber ? ` · Số ${d.draft.data.invoiceNumber}` : ""}
            {lines ? ` · ${lines} dòng` : ""}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center">
          {tier && d.status === "NEEDS_REVIEW" && <span className={`badge badge-${tier.tone}`}>Tin cậy {tier.label.toLowerCase()}</span>}
          <span className={`badge badge-dot ${STATUS_TONE[d.status] ?? "badge-neutral"}`}>{DOCUMENT_STATUS_LABEL[d.status] ?? d.status}</span>
        </span>
        <ChevronRight size={16} className="hidden shrink-0 text-subtle sm:block" />
      </Link>
    </li>
  );
}
