import Link from "@/components/ui/Link";
import { ArrowRight, ClipboardList } from "lucide-react";
import { NewOrderForm } from "@/components/app/procurement/NewOrderForm";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { getI18n, pageTitle } from "@/lib/i18n/server";
import { getAppContext } from "@/lib/server/active-store";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { ymdFromNow } from "@/lib/server/procurement/defaults";
import { getBuyPlan } from "@/lib/server/services/buy-plan";

export const generateMetadata = pageTitle("orders.createPurchaseOrderPageTitle");

export default async function NewOrderPage({ searchParams }: { searchParams: Promise<{ quote?: string; product?: string }> }) {
  const { t } = await getI18n();
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "order.create");
  // the address names a quote or a product only; quantities are worked out again here, never read from the link
  const sp = await searchParams;
  const plan = await getBuyPlan(access, store.mode === "ARC_TESTNET");
  const [text, href, label] = plan.suppliers === 0 ? (["buy.needSupplier", "/app/suppliers", "buy.needSupplierDo"] as const) : plan.drafts > 0 ? (["buy.needConfirm", "/app/quotes", "buy.needConfirmDo"] as const) : (["buy.needQuote", "/app/suppliers", "buy.needQuoteDo"] as const);
  return (
    <>
      <PageHeader title={t("common.createPurchaseOrder")} subtitle={t("buy.subtitle")} />
      {plan.offers.length === 0 ? (
        <section className="app-card">
          <EmptyState icon={ClipboardList} title={t("orders.noConfirmedQuotesYet")} action={<Link href={href} className="btn btn-primary">{t(label)}<ArrowRight size={16} /></Link>}>{t(text)}</EmptyState>
        </section>
      ) : (
        <NewOrderForm storeId={store.id} plan={plan} startWith={sp.quote} product={sp.product} canApprove={hasPermission(access, "order.approve")} canSubmit={hasPermission(access, "order.submit")} defaultDate={ymdFromNow(3, store.timezone)} />
      )}
    </>
  );
}
