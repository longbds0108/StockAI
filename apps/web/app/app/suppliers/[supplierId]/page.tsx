import { getI18n, pageTitle } from "@/lib/i18n/server";
import Link from "next/link";
import { ArrowLeft, ClipboardList } from "lucide-react";
import { CatalogForm, QuoteConfirmButton, QuoteForm } from "@/components/app/procurement/SupplierCommercial";
import { SupplierEditForm } from "@/components/app/procurement/SupplierEditForm";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { CHANNEL_LABEL, TRUST_LABEL } from "@/lib/i18n/procurement";
import { getAppContext } from "@/lib/server/active-store";
import { orNotFound } from "@/lib/server/procurement/not-found";
import { ymdFromNow } from "@/lib/server/procurement/defaults";
import { TRUST_FORMULA } from "@/lib/server/procurement/trust";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { getSupplier } from "@/lib/server/services/suppliers";
import { listProducts } from "@/lib/server/services/products";

export const generateMetadata = pageTitle("orders.supplierDetailsPageTitle");

export default async function SupplierDetailPage({ params }: { params: Promise<{ supplierId: string }> }) {
  const { t, fmt, locale } = await getI18n();
  const { supplierId } = await params;
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "supplier.read");
  const detail = await orNotFound(getSupplier(access, supplierId));
  const canManage = hasPermission(access, "supplier.manage");
  const canQuote = hasPermission(access, "quote.create");
  const canConfirm = hasPermission(access, "quote.confirm");
  const products = canManage || canQuote ? (await listProducts(access, { limit: 200, active: true })).items : [];
  const catalog = detail.catalog;
  const s = detail.supplier;
  const trust = detail.trust;

  return (
    <>
      <Link href="/app/suppliers" className="mb-3 inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-ink">
        <ArrowLeft size={15} aria-hidden />{" "}{t("common.supplier")}
      </Link>
      <PageHeader
        title={s.name}
        subtitle={t("orders.contact", { value: t(CHANNEL_LABEL[s.preferredChannel] ?? s.preferredChannel), value2: s.phone ? ` · ${s.phone}` : "", value3: `${s.zalo ? ` · Zalo ${s.zalo}` : ""}${s.email ? ` · ${s.email}` : ""}${s.country ? ` · ${new Intl.DisplayNames([locale], { type: "region" }).of(s.country)}` : ""}` })}
        meta={s.trusted ? <span className="badge badge-success">{t("common.trusted")}</span> : undefined}
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <section className="app-card min-w-0 p-5 lg:col-span-1">
          <h2 className="text-[13px] font-[620] text-muted">{t("common.confidence")}</h2>
          <p className="mt-2 text-[28px] font-[680] tabular-nums">{trust.state === "SCORED" && trust.score !== null ? `${trust.score}/100` : "—"}</p>
          <p className="mt-1 text-[13px] text-muted">{t(TRUST_LABEL[trust.state] ?? trust.state)}</p>
          <p className="mt-3 text-[12px] leading-relaxed text-subtle">
            {t("orders.verifiedTransactionsAtLeastConfirmedOrders", { transactionCount: trust.transactionCount, minSample: trust.minSample })}
          </p>
          <p className="mt-3 text-[11.5px] leading-relaxed text-subtle">{t("orders.formula", { TRUST_FORMULA })}</p>
        </section>

        <section className="app-card min-w-0 p-5 lg:col-span-2">
          <h2 className="mb-3 text-[15px] font-[620]">{t("orders.currentPurchasePrices")}</h2>
          {catalog.length === 0 ? (
            <p className="text-[13px] text-muted">{t("orders.noPurchasePricesYetEnterPrices")}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t("common.products")}</th>
                    <th className="text-right">{t("common.unitPrice")}</th>
                    <th className="text-right">{t("common.minimum")}</th>
                    <th className="text-right">{t("common.deliveryDays")}</th>
                  </tr>
                </thead>
                <tbody>
                  {catalog.map((c) => (
                    <tr key={c.id}>
                      <td>
                        {c.productName} <span className="text-subtle">· {c.sku}</span>
                      </td>
                      <td className="text-right tabular-nums">
                        {fmt.money(c.unitPriceMinor, c.currency)} / {fmt.unit(c.baseUnit)}
                      </td>
                      <td className="text-right">{c.moqUnits}</td>
                      <td className="text-right">{c.leadDays}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {canManage ? (
            <div className="mt-5 border-t border-line-soft pt-5">
              <h3 className="mb-3 text-[14px] font-[620]">{t("orders.updateAPurchasePrice")}</h3>
              <CatalogForm storeId={store.id} supplierId={s.id} currency={s.currency ?? store.currency} products={products.map((p) => ({ id: p.id, name: p.name, sku: p.sku, baseUnit: fmt.unit(p.baseUnit) }))} />
            </div>
          ) : null}
        </section>
      </div>

      {canManage ? (
        <section className="app-card mt-6 p-5">
          <h2 className="mb-3 text-[15px] font-[620]">{t("orders.supplierDetails")}</h2>
          <SupplierEditForm storeId={store.id} supplier={s} />
        </section>
      ) : null}
      <section className="app-card mt-6 p-5">
        <h2 className="mb-3 text-[15px] font-[620]">{t("common.quotes")}</h2>
        {detail.quotes.length === 0 ? (
          <EmptyState icon={ClipboardList} title={t("common.noQuotesYet")} compact>
            {t("orders.aDraftQuoteMustBeConfirmed")}
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t("common.status")}</th>
                  <th>{t("common.validUntil")}</th>
                  <th className="text-right">{t("orders.lines")}</th>
                  <th className="text-right">{t("common.deliveryFee")}</th>
                  <th className="text-right">{t("common.action")}</th>
                </tr>
              </thead>
              <tbody>
                {detail.quotes.map((q) => (
                  <tr key={q.id}>
                    <td>
                      <span className={`badge badge-${q.status === "CONFIRMED" ? "success" : q.status === "DRAFT" ? "neutral" : "warning"}`}>
                        {q.status === "CONFIRMED" ? t("common.confirmed") : q.status === "DRAFT" ? t("common.draft") : t("common.superseded")}
                      </span>
                      {q.expired && q.status !== "SUPERSEDED" ? <span className="badge badge-danger ml-2">{t("common.expired")}</span> : null}
                    </td>
                    <td>{fmt.day(q.expiresAt)}</td>
                    <td className="text-right">{q.lineCount}</td>
                    <td className="text-right tabular-nums">{fmt.money(q.shippingFeeMinor, q.currency)}</td>
                    <td className="text-right">
                      {q.status === "DRAFT" && canConfirm ? <QuoteConfirmButton storeId={store.id} quoteId={q.id} version={q.version} /> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {canQuote && catalog.length > 0 ? (
          <div className="mt-5 border-t border-line-soft pt-5">
            <h3 className="mb-3 text-[14px] font-[620]">{t("orders.createADraftQuoteFromPurchase")}</h3>
            <QuoteForm
              currency={s.currency ?? store.currency}
              storeId={store.id}
              supplierId={s.id}
              defaultExpiry={ymdFromNow(30, store.timezone)}
              catalog={catalog.map((c) => ({
                productId: c.productId,
                productName: c.productName,
                sku: c.sku,
                baseUnit: c.baseUnit,
                unitPriceMinor: c.unitPriceMinor,
                currency: c.currency,
                moqUnits: c.moqUnits,
                leadDays: c.leadDays,
              }))}
            />
          </div>
        ) : null}
      </section>
    </>
  );
}
