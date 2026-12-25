import { getI18n, pageTitle } from "@/lib/i18n/server";
import { Lock, ScrollText, ShieldCheck } from "lucide-react";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { Pagination } from "@/components/ui/Pagination";
import { getAppContext } from "@/lib/server/active-store";
import { hasPermission, isUuid, requireStoreAccess } from "@/lib/server/permissions/access";
import { listAudit, type AuditEventDto } from "@/lib/server/services/audit";
import { AUDIT_ACTION_LABEL } from "@/lib/i18n/labels";

export const generateMetadata = pageTitle("audit.activityLogPageTitle");

const RESOURCE_LABEL: Record<string, string> = { store: "common.store", membership: "common.members", member: "common.members", product: "common.products" };
const ACTOR_LABEL = { USER: "audit.user", SYSTEM: "common.system" } as const;

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ cursor?: string }> }) {
  const { t, fmt } = await getI18n();
  const { actor, store } = await getAppContext();
  const read = await requireStoreAccess(actor, store.id, "store.read");
  if (!hasPermission(read, "audit.read")) {
    return (
      <>
        <PageHeader title={t("common.activityLog")} />
        <div className="app-card">
          <EmptyState icon={Lock} title={t("audit.youCannotViewThis")}>{t("audit.onlyTheStoreOwnerCanSee")}</EmptyState>
        </div>
      </>
    );
  }
  const access = await requireStoreAccess(actor, store.id, "audit.read");
  const { cursor: raw } = await searchParams;
  const cursor = raw && isUuid(raw) ? raw : undefined;
  const { items, nextCursor } = await listAudit(access, { limit: 50, cursor });

  return (
    <>
      <PageHeader
        title={t("common.activityLog")}
        subtitle={t("audit.whatMembersTheSystemAndThe")}
        meta={
          <span className="badge badge-success">
            <ShieldCheck size={13} />{" "}{t("audit.appendOnlyEntriesCannotBeEdited")}
          </span>
        }
      />
      <div className="app-card overflow-hidden">
        {items.length === 0 ? (
          <EmptyState icon={ScrollText} title={t("audit.noActivityYet")}>{t("audit.changesInThisStoreWillBe")}</EmptyState>
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t("audit.time")}</th>
                    <th>{t("audit.activity")}</th>
                    <th>{t("audit.doneBy")}</th>
                    <th>{t("audit.subject")}</th>
                    <th>{t("audit.dataFingerprint")}</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((e) => (
                    <tr key={e.id}>
                      <td className="whitespace-nowrap tabular-nums text-muted">{fmt.dateTime(e.at)}</td>
                      <td className="font-[580]">{t(AUDIT_ACTION_LABEL[e.action] ?? e.action)}</td>
                      <td>
                        <ActorCell e={e} />
                      </td>
                      <td className="text-muted">{t(RESOURCE_LABEL[e.resource] ?? e.resource)}</td>
                      <td className="font-mono text-[11.5px] text-subtle" title={e.afterHash ?? undefined}>
                        {e.afterHash ? `${e.afterHash.slice(0, 12)}…` : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="divide-y divide-line-soft md:hidden">
              {items.map((e) => (
                <li key={e.id} className="px-4 py-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-[14px] font-[600]">{t(AUDIT_ACTION_LABEL[e.action] ?? e.action)}</p>
                    <span className="shrink-0 text-[12px] tabular-nums text-subtle">{fmt.dateTime(e.at)}</span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[12.5px] text-muted">
                    <ActorCell e={e} />
                    <span className="text-line">•</span>
                    {t(RESOURCE_LABEL[e.resource] ?? e.resource)}
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
        <Pagination basePath="/app/audit" nextCursor={nextCursor} isFirst={!cursor} />
      </div>
    </>
  );
}

async function ActorCell({ e }: { e: AuditEventDto }) {
  const { t } = await getI18n();
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      <span className={`badge ${e.actorType === "USER" ? "badge-neutral" : "badge-accent"}`}>{t(ACTOR_LABEL[e.actorType])}</span>
      {e.actor && <span className="truncate text-[12.5px] text-muted">{e.actor.email ?? e.actor.name ?? t("audit.unknown")}</span>}
    </span>
  );
}
