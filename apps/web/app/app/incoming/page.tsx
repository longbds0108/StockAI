import { getI18n, pageTitle } from "@/lib/i18n/server";
import Link from "@/components/ui/Link";
import { PackageOpen } from "lucide-react";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { OrderStatusBadge } from "@/components/app/procurement/shared";
import { getAppContext } from "@/lib/server/active-store";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { listIncoming } from "@/lib/server/services/receipts";

export const generateMetadata = pageTitle("orders.incomingGoodsPageTitle");

export default async function IncomingPage() {
  const { t, fmt } = await getI18n();
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "order.read");
  const { counted, unconfirmed } = await listIncoming(access);

  return (
    <>
      <PageHeader
        title={t("common.incomingGoods")}
        subtitle={t("orders.countedInProjectedStockOnlyAfter")}
      />
      <section className="app-card mb-6 overflow-hidden">
        <h2 className="border-b border-line-soft px-5 py-3 text-[14px] font-[620]">{t("orders.countedInProjectedStock")}</h2>
        {counted.length === 0 ? (
          <EmptyState icon={PackageOpen} title={t("orders.noConfirmedIncomingGoods")} compact>
            {t("orders.goodsAppearHereWhenASupplier")}
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table is-stacked">
              <thead>
                <tr>
                  <th>{t("common.products")}</th>
                  <th className="text-right">{t("orders.stillToCome")}</th>
                  <th>{t("orders.order2")}</th>
                </tr>
              </thead>
              <tbody>
                {counted.map((c) => (
                  <tr key={c.productId}>
                    <td>
                      {c.productName} <span className="text-subtle">· {c.sku}</span>
                    </td>
                    <td data-label={t("orders.stillToCome")} className="text-right tabular-nums">
                      {c.open} {fmt.unit(c.baseUnit)}
                    </td>
                    <td data-label={t("orders.order2")} className="text-[13px]">
                      {(c.orders as { orderId: string; orderNumber: string; supplierName: string; status: string; open: number; expectedDeliveryDate: string }[]).map((o) => (
                        <span key={o.orderId} className="inline-flex flex-wrap items-center justify-end gap-x-1.5 gap-y-1 sm:mr-3 sm:justify-start">
                          <Link href={`/app/orders/${o.orderId}`} className="whitespace-nowrap text-primary hover:underline">
                            {o.orderNumber}
                          </Link>
                          <OrderStatusBadge status={o.status} />{" "}{t("orders.expected", { supplierName: o.supplierName, expectedDeliveryDate: fmt.day(o.expectedDeliveryDate) })}
                        </span>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {unconfirmed.length > 0 ? (
        <section className="app-card overflow-hidden">
          <h2 className="border-b border-line-soft px-5 py-3 text-[14px] font-[620]">{t("orders.notCountedYetWaitingForSupplier")}</h2>
          <ul className="divide-y divide-line-soft text-[13.5px]">
            {(unconfirmed as { orderId: string; orderNumber: string; productName: string; supplierName: string; status: string; open: number }[]).map((u) => (
              <li key={`${u.orderId}-${u.productName}`} className="flex flex-wrap items-center gap-2 px-5 py-3">
                <Link href={`/app/orders/${u.orderId}`} className="font-[580] text-primary hover:underline">
                  {u.orderNumber}
                </Link>
                <OrderStatusBadge status={u.status} />
                <span>
                  {u.productName} · {u.open} · {u.supplierName}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
