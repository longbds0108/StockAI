import { getI18n, pageTitle } from "@/lib/i18n/server";
import Link from "@/components/ui/Link";
import { ClipboardList } from "lucide-react";
import { CompareForm } from "@/components/app/procurement/CompareForm";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";

import { getAppContext } from "@/lib/server/active-store";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { listQuotes } from "@/lib/server/services/quotes";
import { listProducts } from "@/lib/server/services/products";

export const generateMetadata = pageTitle("orders.quotesPageTitle");

const STATUS: Record<string, { label: string; tone: string }> = {
  DRAFT: { label: "common.draft", tone: "neutral" },
  CONFIRMED: { label: "common.confirmed", tone: "success" },
  SUPERSEDED: { label: "common.superseded", tone: "warning" },
};

export default async function QuotesPage() {
  const { t, fmt } = await getI18n();
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "supplier.read");
  const [quotes, products] = await Promise.all([listQuotes(access), listProducts(access, { limit: 200, active: true })]);

  return (
    <>
      <PageHeader title={t("common.quotes")} subtitle={t("orders.compareConfirmedPricesQuotesWhoseMinimum")} />
      <section className="app-card mb-6 overflow-hidden">
        {quotes.length === 0 ? (
          <EmptyState icon={ClipboardList} title={t("common.noQuotesYet")} compact>
            {t("orders.createAQuoteFromTheSupplier")}
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table is-stacked">
              <thead>
                <tr>
                  <th>{t("common.supplier")}</th>
                  <th>{t("common.status")}</th>
                  <th>{t("common.validUntil")}</th>
                  <th className="text-right">{t("common.deliveryFee")}</th>
                </tr>
              </thead>
              <tbody>
                {quotes.map((q) => {
                  const st = STATUS[q.status] ?? { label: q.status, tone: "neutral" };
                  return (
                    <tr key={q.id}>
                      <td>
                        <Link href={`/app/suppliers/${q.supplierId}`} className="font-[580] text-primary hover:underline">
                          {q.supplierName ?? "—"}
                        </Link>
                      </td>
                      <td data-label={t("common.status")}>
                        <span className={`badge badge-${st.tone}`}>{t(st.label)}</span>
                        {q.expired && q.status !== "SUPERSEDED" ? <span className="badge badge-danger ml-2">{t("common.expired")}</span> : null}
                      </td>
                      <td data-label={t("common.validUntil")}>{fmt.day(q.expiresAt)}</td>
                      <td data-label={t("common.deliveryFee")} className="text-right tabular-nums">{fmt.money(q.shippingFeeMinor, q.currency)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className="app-card p-5">
        <h2 className="mb-4 text-[15px] font-[620]">{t("common.compareQuotes")}</h2>
        <CompareForm storeId={store.id} products={products.items.map((p) => ({ id: p.id, name: p.name, sku: p.sku, baseUnit: fmt.unit(p.baseUnit) }))} />
      </section>
    </>
  );
}
