import { getI18n, pageTitle } from "@/lib/i18n/server";
import Link from "@/components/ui/Link";
import { ChevronRight, FileImage, FileText, Inbox } from "lucide-react";
import { AutoRefresh } from "@/components/ui/AutoRefresh";
import { UploadDocument } from "@/components/app/documents/UploadDocument";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { Pagination } from "@/components/ui/Pagination";
import { getAppContext } from "@/lib/server/active-store";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { listDocuments, type DocumentDto } from "@/lib/server/services/documents";
import { confidenceTier, DOCUMENT_STATUS_LABEL } from "@/lib/i18n/labels";

export const generateMetadata = pageTitle("common.documentsPageTitle");

const STATUS_TONE: Record<string, string> = {
  QUEUED: "badge-neutral",
  PROCESSING: "badge-neutral",
  NEEDS_REVIEW: "badge-warning",
  FAILED: "badge-danger",
  CONFIRMED: "badge-success",
  DISCARDED: "badge-neutral",
};

export default async function DocumentsPage({ searchParams }: { searchParams: Promise<{ cursor?: string }> }) {
  const { t } = await getI18n();
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "inventory.read");
  const { cursor } = await searchParams;
  const { items, nextCursor } = await listDocuments(access, { limit: 30, cursor });
  const busy = items.some((d) => d.status === "QUEUED" || d.status === "PROCESSING");

  return (
    <>
      <PageHeader title={t("common.documents")} subtitle={t("documents.purchaseInvoicesUploadOrPhotographOne")} />
      {busy && <AutoRefresh seconds={2.5} />}
      {hasPermission(access, "document.upload") && (
        <div className="mb-5">
          <UploadDocument storeId={store.id} />
        </div>
      )}

      <section className="app-card overflow-hidden">
        <div className="card-head border-b border-line-soft px-5 py-4">
          <h2 className="card-title">{t("documents.uploadedDocuments")}</h2>
        </div>
        {items.length === 0 ? (
          <EmptyState icon={Inbox} title={t("documents.noDocumentsYet")} compact>
            {t("documents.photographTheInvoiceWhenGoodsArrive")}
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

async function DocumentRow({ d }: { d: DocumentDto }) {
  const { t, fmt } = await getI18n();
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
            {fmt.dateTime(d.createdAt)}
            {d.draft?.data.invoiceNumber ? t("documents.no2", { invoiceNumber: d.draft.data.invoiceNumber }) : ""}
            {lines ? t("documents.lines", { lines }) : ""}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center">
          {tier && d.status === "NEEDS_REVIEW" && <span className={`badge badge-${tier.tone}`}>{t("documents.confidence", { value: t(tier.label).toLowerCase() })}</span>}
          <span className={`badge badge-dot ${STATUS_TONE[d.status] ?? "badge-neutral"}`}>{t(DOCUMENT_STATUS_LABEL[d.status] ?? d.status)}</span>
        </span>
        <ChevronRight size={16} className="hidden shrink-0 text-subtle sm:block" />
      </Link>
    </li>
  );
}
