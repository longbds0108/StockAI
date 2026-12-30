import { getI18n, pageTitle } from "@/lib/i18n/server";
import Link from "@/components/ui/Link";
import { ArrowLeft, FileSpreadsheet, Lock } from "lucide-react";
import { ImportWizard } from "@/components/app/inventory/ImportWizard";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { getAppContext } from "@/lib/server/active-store";
import { getEnv } from "@/lib/server/env";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { listImportBatches } from "@/lib/server/services/imports";

export const generateMetadata = pageTitle("inventory.importFromCsvPageTitle");

export default async function ImportPage({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const { t, fmt } = await getI18n();
  const { actor, store } = await getAppContext();
  const read = await requireStoreAccess(actor, store.id, "store.read");
  const back = (
    <Link href="/app/inventory" className="mb-4 inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-ink">
      <ArrowLeft size={15} />{" "}{t("common.inventory")}
    </Link>
  );
  if (!hasPermission(read, "import.run")) {
    return (
      <>
        {back}
        <PageHeader title={t("inventory.importFromACsvFile")} />
        <div className="app-card">
          <EmptyState icon={Lock} title={t("inventory.youCannotImportData")}>{t("inventory.yourRoleCanOnlyViewAsk")}</EmptyState>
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
      <PageHeader title={t("inventory.importFromACsvFile")} subtitle={t("inventory.addAProductListWithOpening")} />
      <ImportWizard storeId={store.id} maxBytes={env.IMPORT_MAX_BYTES} maxRows={env.IMPORT_MAX_ROWS} canProducts={canProducts} initialKind={initialKind} />

      <section className="app-card mt-5 overflow-hidden">
        <div className="card-head border-b border-line-soft px-5 py-4">
          <h2 className="card-title">{t("inventory.recentImports")}</h2>
        </div>
        {batches.length === 0 ? (
          <EmptyState icon={FileSpreadsheet} title={t("inventory.noFilesImportedYet")} compact>
            {t("inventory.everyImportHasItsOwnId")}
          </EmptyState>
        ) : (
          <ul className="divide-y divide-line-soft">
            {batches.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-[13px]">
                <span className="min-w-0 flex-1 truncate font-[560] text-ink">{b.fileName}</span>
                <span className="badge badge-neutral">{b.kind === "PRODUCTS" ? t("common.products") : t("inventory.sales")}</span>
                <span className="text-muted">
                  {t("inventory.added", { createdCount: fmt.qty(b.createdCount), value: b.skippedCount ? t("inventory.skipped", { skippedCount: fmt.qty(b.skippedCount) }) : "" })}
                </span>
                <span className="text-[12.5px] text-subtle">{fmt.dateTime(b.createdAt)}</span>
                <span className="w-full font-mono text-[11px] text-subtle sm:w-auto" title={t("inventory.importId")}>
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
