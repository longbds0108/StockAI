import { getI18n, pageTitle } from "@/lib/i18n/server";
import Link from "@/components/ui/Link";
import { ArrowLeft } from "lucide-react";
import { ReceiptForm } from "@/components/app/procurement/ReceiptForm";
import { PageHeader } from "@/components/ui/PageHeader";
import { getAppContext } from "@/lib/server/active-store";
import { orNotFound } from "@/lib/server/procurement/not-found";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { getOrder } from "@/lib/server/services/orders";

export const generateMetadata = pageTitle("orders.receiveGoodsPageTitle");

export default async function ReceivePage({ params }: { params: Promise<{ orderId: string }> }) {
  const { t } = await getI18n();
  const { orderId } = await params;
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "order.read");
  const o = await orNotFound(getOrder(access, orderId));
  const open = o.lines.filter((l) => l.qtyOpen > 0);
  const can = o.actions.receive && open.length > 0;
  // allowed, because goods can arrive early; but the supplier was told not to send before the money is held
  const notHeld = o.escrow?.configured === true && o.currency === "USDC" && !["Funded", "Confirmed", "Shipped", "Disputed", "Settled", "PartiallySettled"].includes(o.escrow.state?.name ?? "");

  return (
    <>
      <Link href={`/app/orders/${o.id}`} className="mb-3 inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-ink">
        <ArrowLeft size={15} aria-hidden />{" "}{t("common.order", { number: o.number })}
      </Link>
      <PageHeader
        title={t("common.receiveGoods")}
        subtitle={t("orders.onlyTheQuantityReceivedInGood")}
      />
      <section className="app-card p-5">
        {can && notHeld && <p className="alert-info mb-5">{t("receive.notHeld", { supplier: o.supplier.name })}</p>}
        {can ? (
          <ReceiptForm
            storeId={store.id}
            orderId={o.id}
            startRef={`${o.number}-${o.receipts.length + 1}`}
            lines={open.map((l) => ({ id: l.id, productName: l.productName, baseUnit: l.baseUnit, qtyOrdered: l.qtyOrdered, qtyOpen: l.qtyOpen }))}
          />
        ) : (
          <p className="text-[14px] text-muted">{t("orders.thisOrderHasNothingLeftTo")}</p>
        )}
      </section>
    </>
  );
}
