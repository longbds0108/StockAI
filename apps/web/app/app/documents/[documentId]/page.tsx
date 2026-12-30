import { getI18n, pageTitle } from "@/lib/i18n/server";
import Link from "@/components/ui/Link";
import { notFound } from "next/navigation";
import { ArrowLeft, CheckCircle2, ExternalLink, Loader2, XCircle } from "lucide-react";
import { AutoRefresh } from "@/components/ui/AutoRefresh";
import { DocumentActions } from "@/components/app/documents/DocumentActions";
import { DocumentReview } from "@/components/app/documents/DocumentReview";
import { getAppContext } from "@/lib/server/active-store";
import { getDb } from "@/lib/server/db";
import { hasPermission, isUuid, requireStoreAccess } from "@/lib/server/permissions/access";
import { getDocument } from "@/lib/server/services/documents";
import { OPEN_ORDER_STATUSES, type OrderStatus } from "@/lib/server/procurement/state";
import { DOCUMENT_ERROR_LABEL, DOCUMENT_STATUS_LABEL } from "@/lib/i18n/labels";

export const generateMetadata = pageTitle("common.documentsPageTitle");

export default async function DocumentPage({ params }: { params: Promise<{ documentId: string }> }) {
  const { t, fmt } = await getI18n();
  const { documentId } = await params;
  if (!isUuid(documentId)) notFound();
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "inventory.read");
  const doc = await getDocument(access, documentId).catch(() => null);
  if (!doc) notFound();

  const canUpload = hasPermission(access, "document.upload");
  const canConfirm = hasPermission(access, "extraction.confirm");
  const fileUrl = `/api/v1/stores/${store.id}/documents/${doc.id}/file`;
  const busy = doc.status === "QUEUED" || doc.status === "PROCESSING";
  const db = getDb();
  const products =
    doc.status === "NEEDS_REVIEW"
      ? await db.product.findMany({
          where: { storeId: access.storeId, active: true },
          orderBy: { name: "asc" },
          select: { id: true, name: true, sku: true, barcode: true, baseUnit: true, packSize: true },
        })
      : [];
  // open orders this invoice may belong to (link it, or give a reason it still adds stock)
  const openOrders =
    doc.status === "NEEDS_REVIEW" && canConfirm
      ? await db.purchaseOrder.findMany({
          where: { storeId: access.storeId, status: { in: [...OPEN_ORDER_STATUSES] as OrderStatus[] } },
          orderBy: { createdAt: "desc" },
          take: 50,
          select: { id: true, number: true, supplier: { select: { name: true } } },
        })
      : [];
  const movements =
    doc.status === "CONFIRMED"
      ? await db.inventoryMovement.findMany({
          where: { storeId: access.storeId, sourceType: "DOCUMENT", sourceId: doc.id },
          orderBy: { sourceLine: "asc" },
          select: { id: true, delta: true, balanceAfter: true, product: { select: { id: true, name: true, baseUnit: true } } },
        })
      : [];

  return (
    <>
      {busy && <AutoRefresh seconds={2.5} />}
      <Link href="/app/documents" className="mb-4 inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-ink">
        <ArrowLeft size={15} />{" "}{t("common.documents")}
      </Link>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="truncate text-[22px] font-[650] tracking-[-0.02em]">{doc.draft?.data.supplierName || doc.fileName}</h1>
          <p className="text-[12.5px] text-muted">
            {t("documents.uploaded", { fileName: doc.fileName, createdAt: fmt.dateTime(doc.createdAt), value: t(DOCUMENT_STATUS_LABEL[doc.status]) })}
          </p>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <section className="app-card h-fit overflow-hidden lg:sticky lg:top-20" aria-label={t("documents.originalDocument")}>
          <div className="flex items-center justify-between border-b border-line-soft px-4 py-3">
            <h2 className="card-title">{t("documents.original")}</h2>
            <a href={fileUrl} target="_blank" rel="noopener" className="inline-flex items-center gap-1 text-[12.5px] text-muted hover:text-ink">
              {t("documents.openFullSize")}{" "}<ExternalLink size={13} />
            </a>
          </div>
          {doc.contentType === "application/pdf" ? (
            <iframe src={fileUrl} title={t("documents.pdfDocument")} className="h-[60vh] w-full bg-canvas lg:h-[75vh]" />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element -- private, authenticated file; not for next/image
            <img src={fileUrl} alt={t("documents.photoOfTheOriginalDocument")} className="max-h-[75vh] w-full bg-canvas object-contain" />
          )}
        </section>

        <div className="min-w-0">
          {busy && (
            <div className="app-card flex items-start gap-3 p-5">
              <Loader2 size={20} className="mt-0.5 shrink-0 animate-spin text-primary" aria-hidden />
              <div>
                <p className="text-[14px] font-[600]">{t("documents.readingTheDocument")}</p>
                <p className="mt-0.5 text-[13px] text-muted">
                  {t("documents.thisUsuallyTakesAFewSeconds", { value: doc.lastError ? t("documents.theLastAttemptFailedStockaiIs") : "" })}
                </p>
              </div>
            </div>
          )}

          {doc.status === "FAILED" && (
            <div className="app-card p-5">
              <div className="flex items-start gap-3">
                <XCircle size={20} className="mt-0.5 shrink-0 text-danger" aria-hidden />
                <div>
                  <p className="text-[14px] font-[600]">{t("documents.theDocumentCouldNotBeRead")}</p>
                  <p className="mt-0.5 text-[13px] text-muted">{t("documents.youCanEnterTheLinesBy", { value: t(DOCUMENT_ERROR_LABEL[doc.lastError ?? ""] ?? "documents.somethingWentWrongWhileReadingThe") })}</p>
                </div>
              </div>
              {canUpload && (
                <div className="mt-4">
                  <DocumentActions
                    storeId={store.id}
                    documentId={doc.id}
                    actions={[...(["TIMEOUT", "ENGINE_FAILED"].includes(doc.lastError ?? "") ? (["retry"] as const) : []), "manual", "discard"]}
                  />
                </div>
              )}
            </div>
          )}

          {doc.status === "NEEDS_REVIEW" && doc.draft && (
            <>
              {canUpload ? (
                <DocumentReview
                  storeId={store.id}
                  doc={doc}
                  products={products}
                  canConfirm={canConfirm}
                  openOrders={openOrders.map((o) => ({ id: o.id, number: o.number, supplierName: o.supplier.name }))}
                />
              ) : (
                <p className="app-card p-5 text-[13px] text-muted">{t("documents.thisDocumentIsWaitingForReview")}</p>
              )}
              {canUpload && (
                <div className="mt-5 border-t border-line-soft pt-4">
                  <DocumentActions storeId={store.id} documentId={doc.id} actions={["discard"]} />
                </div>
              )}
            </>
          )}

          {doc.status === "CONFIRMED" && doc.draft && (
            <section className="app-card overflow-hidden">
              <div className="flex items-start gap-3 border-b border-line-soft p-5">
                <CheckCircle2 size={20} className="mt-0.5 shrink-0 text-success" aria-hidden />
                <div>
                  <p className="text-[14px] font-[600]">{t("common.addedToStock")}</p>
                  <p className="mt-0.5 text-[13px] text-muted">
                    {t("documents.invoiceTotal", { value: doc.draft.reviewedAt ? t("documents.confirmed", { reviewedAt: fmt.dateTime(doc.draft.reviewedAt) }) : "", value2: doc.draft.data.invoiceNumber ? t("documents.no", { invoiceNumber: doc.draft.data.invoiceNumber }) : "", totalMinor: fmt.money(doc.draft.data.totalMinor, doc.draft.data.currency ?? "VND") })}
                  </p>
                </div>
              </div>
              <ul className="divide-y divide-line-soft">
                {movements.map((m) => (
                  <li key={m.id} className="flex items-center justify-between gap-3 px-5 py-3 text-[13.5px]">
                    <Link href={`/app/inventory/${m.product.id}`} className="min-w-0 truncate font-[560] hover:text-primary-deep">
                      {m.product.name}
                    </Link>
                    <span className="shrink-0 text-right">
                      <span className="num font-[620] text-success">+{fmt.qty(m.delta)}</span> <span className="text-[12px] text-muted">{t("documents.left", { baseUnit: fmt.unit(m.product.baseUnit), balanceAfter: fmt.qty(m.balanceAfter) })}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {doc.status === "DISCARDED" && <p className="app-card p-5 text-[13px] text-muted">{t("documents.thisDocumentWasDiscardedStockDid")}</p>}
        </div>
      </div>
    </>
  );
}
