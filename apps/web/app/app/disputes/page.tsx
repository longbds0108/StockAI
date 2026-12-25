import { getI18n, pageTitle } from "@/lib/i18n/server";
import Link from "next/link";
import { Gavel } from "lucide-react";
import { ResolveDisputeButton } from "@/components/app/procurement/ResolveDisputeButton";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";

import { DISPUTE_REASON_LABEL, DISPUTE_STATUS_LABEL } from "@/lib/i18n/procurement";
import { getAppContext } from "@/lib/server/active-store";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { listDisputes } from "@/lib/server/services/disputes";

export const generateMetadata = pageTitle("orders.disputesPageTitle");

export default async function DisputesPage() {
  const { t, fmt } = await getI18n();
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "order.read");
  const disputes = await listDisputes(access);
  const canResolve = hasPermission(access, "order.approve");

  return (
    <>
      <PageHeader
        title={t("common.disputes")}
        subtitle={t("orders.buyerProtectionRecordsKeptOffChain")}
      />
      {disputes.length === 0 ? (
        <section className="app-card">
          <EmptyState icon={Gavel} title={t("orders.noDisputesYet")} compact>
            {t("orders.openADisputeFromTheOrder")}
          </EmptyState>
        </section>
      ) : (
        <div className="space-y-4">
          {disputes.map((d) => (
            <section key={d.id} className="app-card p-5">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <span className={`badge badge-${d.status === "OPEN" ? "warning" : "success"}`}>{t(DISPUTE_STATUS_LABEL[d.status] ?? d.status)}</span>
                <span className="font-[620]">{t(DISPUTE_REASON_LABEL[d.reason] ?? d.reason)}</span>
                <Link href={`/app/orders/${d.order.id}`} className="text-[13px] text-primary hover:underline">
                  {t("orders.order", { number: d.order.number, supplierName: d.order.supplierName })}
                </Link>
              </div>
              <p className="text-[14px]">{d.description}</p>
              <p className="mt-1 text-[12px] text-subtle">{t("orders.opened", { openedAt: fmt.dateTime(d.openedAt) })}</p>
              <ol className="mt-3 space-y-1 text-[12.5px] text-muted">
                {d.timeline.map((e, i) => (
                  <li key={`${e.at}-${i}`}>
                    {fmt.dateTime(e.at)} · {e.action}
                    {e.note ? ` · ${e.note}` : ""}
                  </li>
                ))}
              </ol>
              {d.status === "OPEN" && canResolve ? (
                <div className="mt-4 max-w-md border-t border-line-soft pt-4">
                  <ResolveDisputeButton storeId={store.id} disputeId={d.id} />
                </div>
              ) : null}
            </section>
          ))}
        </div>
      )}
    </>
  );
}
