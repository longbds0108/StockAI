import { getI18n, pageTitle } from "@/lib/i18n/server";
import Link from "next/link";
import { ClipboardList } from "lucide-react";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { OrderStatusBadge, PaymentStatusBadge } from "@/components/app/procurement/shared";
import { getAppContext } from "@/lib/server/active-store";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { listOrders } from "@/lib/server/services/orders";

export const generateMetadata = pageTitle("orders.purchaseOrdersPageTitle");

export default async function OrdersPage({ searchParams }: { searchParams: Promise<{ status?: string; supplierId?: string }> }) {
  const { t, fmt } = await getI18n();
  const sp = await searchParams;
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "order.read");
  const orders = await listOrders(access, { status: sp.status, supplierId: sp.supplierId, limit: 100 });
  const canCreate = hasPermission(access, "order.create");

  return (
    <>
      <PageHeader
        title={t("common.purchaseOrders")}
        subtitle={t("orders.everyOrderNeedsTheStoreOwner")}
        action={canCreate ? <Link href="/app/orders/new" className="btn btn-primary btn-sm">{t("common.createPurchaseOrder")}</Link> : undefined}
      />
      <section className="app-card overflow-hidden">
        {orders.length === 0 ? (
          <EmptyState icon={ClipboardList} title={t("orders.noPurchaseOrdersYet")} compact>
            {t("orders.createAnOrderFromAConfirmed")}
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table is-stacked">
              <thead>
                <tr>
                  <th>{t("orders.orderNo")}</th>
                  <th>{t("common.supplier")}</th>
                  <th>{t("common.status")}</th>
                  <th>{t("orders.payTitle")}</th>
                  <th>{t("common.expectedDeliveryDate")}</th>
                  <th className="text-right">{t("orders.total")}</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.id}>
                    <td>
                      <Link href={`/app/orders/${o.id}`} className="font-[580] text-primary hover:underline">
                        {o.number}
                      </Link>
                      {o.disputed ? <span className="badge badge-danger ml-2">{t("common.disputes")}</span> : null}
                    </td>
                    <td data-label={t("common.supplier")}>{o.supplierName}</td>
                    <td data-label={t("common.status")}>
                      <OrderStatusBadge status={o.status} />
                    </td>
                    <td data-label={t("orders.payTitle")}>
                      {o.payment && !["DRAFT", "PENDING_APPROVAL", "REJECTED", "CANCELED"].includes(o.status) ? (
                        <>
                          <PaymentStatusBadge status={o.payment.status} />
                          {o.payment.dueOn ? <span className={`block text-[12px] ${o.payment.overdue ? "font-[580] text-danger" : "text-muted"}`}>{t("orders.payDue")} {fmt.day(o.payment.dueOn)}</span> : null}
                        </>
                      ) : "—"}
                    </td>
                    <td data-label={t("common.expectedDeliveryDate")}>{fmt.day(o.expectedDeliveryDate)}</td>
                    <td data-label={t("orders.total")} className="text-right tabular-nums">{fmt.money(o.totalMinor, o.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
