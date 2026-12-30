import { getI18n, pageTitle } from "@/lib/i18n/server";
import Link from "@/components/ui/Link";
import { Truck } from "lucide-react";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { SupplierForm } from "@/components/app/procurement/SupplierForm";
import { CHANNEL_LABEL } from "@/lib/i18n/procurement";
import { getAppContext } from "@/lib/server/active-store";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { listSuppliers } from "@/lib/server/services/suppliers";

export const generateMetadata = pageTitle("orders.suppliersPageTitle");

export default async function SuppliersPage() {
  const { t } = await getI18n();
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "supplier.read");
  const suppliers = await listSuppliers(access);
  const canManage = hasPermission(access, "supplier.manage");

  return (
    <>
      <PageHeader title={t("common.supplier")} subtitle={t("orders.contactsPurchasePricesAndReliabilitySuppliers")} />
      <div className="grid items-start gap-5 lg:grid-cols-[1fr_360px]">
        <section className="app-card overflow-hidden">
          {suppliers.length === 0 ? (
            <EmptyState icon={Truck} title={t("orders.noSuppliersYet")} compact>
              {t("orders.addYourFirstSupplierToStart")}
            </EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <table className="data-table is-stacked">
                <thead>
                  <tr>
                    <th>{t("orders.name")}</th>
                    <th>{t("orders.preferredContact")}</th>
                    <th className="text-right">{t("orders.openOrders")}</th>
                    <th>{t("common.status")}</th>
                  </tr>
                </thead>
                <tbody>
                  {suppliers.map((s) => (
                    <tr key={s.id}>
                      <td>
                        <Link href={`/app/suppliers/${s.id}`} className="font-[580] text-primary hover:underline">
                          {s.name}
                        </Link>
                        {s.trusted ? <span className="badge badge-success ml-2">{t("common.trusted")}</span> : null}
                      </td>
                      <td data-label={t("orders.preferredContact")} className="text-[13px]">
                        {t(CHANNEL_LABEL[s.preferredChannel] ?? s.preferredChannel)}
                        {s.preferredChannel === "ZALO" ? (s.zalo ? ` · ${s.zalo}` : "") : s.phone ? ` · ${s.phone}` : ""}
                      </td>
                      <td data-label={t("orders.openOrders")} className="text-right tabular-nums">{s.openOrders}</td>
                      <td data-label={t("common.status")}>{s.status === "ACTIVE" ? <span className="badge badge-neutral">{t("common.active2")}</span> : <span className="badge badge-warning">{t("orders.inactive")}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        {canManage ? (
          <section className="app-card p-5">
            <h2 className="mb-4 text-[15px] font-[620]">{t("common.addSupplier")}</h2>
            <SupplierForm storeId={store.id} />
          </section>
        ) : null}
      </div>
    </>
  );
}
