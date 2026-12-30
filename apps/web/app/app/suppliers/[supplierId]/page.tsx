import { getI18n, pageTitle } from "@/lib/i18n/server";
import Link from "@/components/ui/Link";
import { ArrowLeft, ClipboardList } from "lucide-react";
import { QuoteConfirmButton, QuoteDraft } from "@/components/app/procurement/SupplierCommercial";
import { SupplierEditForm } from "@/components/app/procurement/SupplierEditForm";
import { SupplierWallets } from "@/components/app/procurement/SupplierWallets";
import { EmptyState } from "@/components/ui/EmptyState";
import { Fold } from "@/components/ui/Fold";
import { PageHeader } from "@/components/ui/PageHeader";
import { CHANNEL_LABEL, TRUST_LABEL } from "@/lib/i18n/procurement";
import { ownerSigner } from "@/lib/server/chain/signer";
import { chainConfig } from "@/lib/server/chain/config";
import { getDb } from "@/lib/server/db";
import { getAppContext } from "@/lib/server/active-store";
import { orNotFound } from "@/lib/server/procurement/not-found";
import { ymdFromNow } from "@/lib/server/procurement/defaults";
import { TRUST_MIN_SAMPLE, TRUST_WEIGHTS } from "@/lib/server/procurement/trust";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { getSupplier } from "@/lib/server/services/suppliers";
import { listProducts } from "@/lib/server/services/products";

export const generateMetadata = pageTitle("orders.supplierDetailsPageTitle");

const share = (weight: number) => Math.round(weight * 100);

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
  const arc = store.mode === "ARC_TESTNET" && hasPermission(access, "supplier.verifyPayout");
  const wallets = arc ? await getDb().supplierWallet.findMany({ where: { storeId: access.storeId, supplierId: s.id }, orderBy: { createdAt: "desc" }, select: { id: true, address: true, status: true, allowedOnChain: true } }) : [];
  const hasVault = arc && chainConfig() !== null && (await getDb().chainVault.count({ where: { storeId: access.storeId } })) > 0;
  const usable = detail.quotes.find((q) => q.status === "CONFIRMED" && !q.expired);

  return (
    <>
      <Link href="/app/suppliers" className="mb-3 inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-ink">
        <ArrowLeft size={15} aria-hidden />{" "}{t("common.supplier")}
      </Link>
      <PageHeader
        title={s.name}
        subtitle={t("orders.contact", { value: t(CHANNEL_LABEL[s.preferredChannel] ?? s.preferredChannel), value2: s.phone ? ` · ${s.phone}` : "", value3: `${s.zalo ? ` · ${t("common.messagingApp")}: ${s.zalo}` : ""}${s.email ? ` · ${s.email}` : ""}${s.country ? ` · ${new Intl.DisplayNames([locale], { type: "region" }).of(s.country)}` : ""}` })}
        action={usable && hasPermission(access, "order.create") ? <Link href={`/app/orders/new?quote=${usable.id}`} className="btn btn-primary">{t("supplier.order")}</Link> : undefined}
        meta={s.trusted ? <span className="badge badge-success">{t("common.trusted")}</span> : undefined}
      />

      <div className="space-y-5">
      <section className="app-card p-5 sm:p-6">
        <h2 className="mb-3 text-[15px] font-[620]">{t("common.quotes")}</h2>
        {detail.quotes.length === 0 ? (
          products.length === 0 ? (
            <EmptyState icon={ClipboardList} title={t("common.noQuotesYet")} action={canManage ? <Link href="/app/products?new=1" className="btn btn-primary btn-sm">{t("common.addProduct")}</Link> : undefined} compact>
              {t("orders.addProductsBeforeEnteringPrices")}
            </EmptyState>
          ) : <p className="text-[13.5px] leading-relaxed text-muted">{t("quote.first", { supplier: s.name })}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table is-stacked">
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
                    <td data-label={t("common.validUntil")}>{fmt.day(q.expiresAt)}</td>
                    <td data-label={t("orders.lines")} className="text-right">
                      <details open={q.status === "DRAFT"}>
                        <summary className="cursor-pointer">{q.lineCount}</summary>
                        <ul className="mt-1 space-y-0.5 text-[12.5px] text-muted">
                          {q.lines.map((l) => <li key={l.id}>{t("qread.line", { name: l.productName, price: fmt.money(l.unitPriceMinor, q.currency), moq: l.moqUnits, days: l.leadDays })}</li>)}
                        </ul>
                      </details>
                    </td>
                    <td data-label={t("common.deliveryFee")} className="text-right tabular-nums">{fmt.money(q.shippingFeeMinor, q.currency)}</td>
                    <td data-label={t("common.action")} className="text-right">
                      {q.status === "DRAFT" && canConfirm ? <QuoteConfirmButton storeId={store.id} quoteId={q.id} version={q.version} /> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {canQuote && products.length > 0 ? (
          <details className="mt-5 border-t border-line-soft pt-5" open={!usable && !detail.quotes.some((q) => q.status === "DRAFT")}>
            <summary className="mb-3 cursor-pointer text-[14px] font-[620]">{t(detail.quotes.length ? "quote.new" : "quote.enter")}</summary>
            <QuoteDraft
              storeId={store.id}
              supplierId={s.id}
              canConfirm={canConfirm}
              products={products.map((p) => ({ id: p.id, name: p.name, sku: p.sku, baseUnit: p.baseUnit }))}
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
          </details>
        ) : null}
      </section>
      {arc ? (
        <section className="app-card p-5 sm:p-6">
          <h2 className="mb-3 text-[15px] font-[620]">{t("swallet.title")}</h2>
          <SupplierWallets storeId={store.id} supplierId={s.id} wallets={wallets.map((w) => ({ id: w.id, address: w.address, status: w.status, allowed: w.allowedOnChain }))} signer={hasVault ? await ownerSigner(access) : null} canRequest={chainConfig() !== null} />
          {!hasVault ? <p className="hint mt-3">{chainConfig() ? <>{t("supplier.needVault")} <Link href="/app/setup?step=VAULT" className="font-[560] text-primary-deep hover:underline">{t("vaultSetup.CREATE")}</Link></> : t("error.chainNotConfigured")}</p> : null}
        </section>
      ) : null}

      <Fold title={t("orders.currentPurchasePrices")} badge={catalog.length > 0 && <span className="badge badge-neutral">{catalog.length}</span>}>
          {catalog.length === 0 ? (
            <p className="text-[13px] text-muted">{t("orders.noPurchasePricesYetEnterPrices")}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="data-table is-stacked">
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
                      <td data-label={t("common.unitPrice")} className="text-right tabular-nums">
                        {fmt.money(c.unitPriceMinor, c.currency)} / {fmt.unit(c.baseUnit)}
                      </td>
                      <td data-label={t("common.minimum")} className="text-right">{c.moqUnits}</td>
                      <td data-label={t("common.deliveryDays")} className="text-right">{c.leadDays}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </Fold>
      {canManage ? <Fold title={t("orders.supplierDetails")}><SupplierEditForm storeId={store.id} supplier={s} /></Fold> : null}
      <Fold title={t("supplier.reliability")} badge={<span className="badge badge-neutral">{trust.state === "SCORED" && trust.score !== null ? `${trust.score}/100` : t(TRUST_LABEL[trust.state] ?? trust.state)}</span>}>
          <p className="mt-2 text-[28px] font-[680] tabular-nums">{trust.state === "SCORED" && trust.score !== null ? `${trust.score}/100` : "—"}</p>
          <p className="mt-1 text-[13px] text-muted">{t(TRUST_LABEL[trust.state] ?? trust.state)}</p>
          <p className="mt-3 text-[12px] leading-relaxed text-subtle">
            {t("orders.verifiedTransactionsAtLeastConfirmedOrders", { transactionCount: trust.transactionCount, minSample: trust.minSample })}
          </p>
          <p className="mt-3 text-[11.5px] leading-relaxed text-subtle">{t("orders.formula", { onTime: share(TRUST_WEIGHTS.onTime), full: share(TRUST_WEIGHTS.fullQty), done: share(TRUST_WEIGHTS.completion), kept: share(TRUST_WEIGHTS.noCancellation), min: TRUST_MIN_SAMPLE })}</p>
      </Fold>
      </div>
    </>
  );
}
