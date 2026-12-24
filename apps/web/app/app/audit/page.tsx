import { Lock, ScrollText, ShieldCheck } from "lucide-react";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { Pagination } from "@/components/ui/Pagination";
import { getAppContext } from "@/lib/server/active-store";
import { hasPermission, isUuid, requireStoreAccess } from "@/lib/server/permissions/access";
import { listAudit, type AuditEventDto } from "@/lib/server/services/audit";
import { AUDIT_ACTION_LABEL, formatDateTime } from "@/lib/i18n/vi";

export const metadata = { title: "Nhật ký · StockAI" };

const RESOURCE_LABEL: Record<string, string> = { store: "Cửa hàng", membership: "Thành viên", member: "Thành viên", product: "Sản phẩm" };
const ACTOR_LABEL = { USER: "Người dùng", SYSTEM: "Hệ thống" } as const;

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ cursor?: string }> }) {
  const { actor, store } = await getAppContext();
  const read = await requireStoreAccess(actor, store.id, "store.read");
  if (!hasPermission(read, "audit.read")) {
    return (
      <>
        <PageHeader title="Nhật ký" />
        <div className="app-card">
          <EmptyState icon={Lock} title="Không có quyền xem">Chỉ chủ cửa hàng xem được nhật ký hoạt động.</EmptyState>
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
        title="Nhật ký"
        subtitle="Hoạt động của thành viên, hệ thống và trợ lý AI trong cửa hàng."
        meta={
          <span className="badge badge-success">
            <ShieldCheck size={13} /> Chỉ ghi thêm, không sửa hoặc xóa được
          </span>
        }
      />
      <div className="app-card overflow-hidden">
        {items.length === 0 ? (
          <EmptyState icon={ScrollText} title="Chưa có hoạt động">Các thay đổi trong cửa hàng sẽ được ghi lại ở đây.</EmptyState>
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Thời gian</th>
                    <th>Hoạt động</th>
                    <th>Thực hiện bởi</th>
                    <th>Đối tượng</th>
                    <th>Dấu vết dữ liệu</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((e) => (
                    <tr key={e.id}>
                      <td className="whitespace-nowrap tabular-nums text-muted">{formatDateTime(e.at)}</td>
                      <td className="font-[580]">{AUDIT_ACTION_LABEL[e.action] ?? e.action}</td>
                      <td>
                        <ActorCell e={e} />
                      </td>
                      <td className="text-muted">{RESOURCE_LABEL[e.resource] ?? e.resource}</td>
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
                    <p className="text-[14px] font-[600]">{AUDIT_ACTION_LABEL[e.action] ?? e.action}</p>
                    <span className="shrink-0 text-[12px] tabular-nums text-subtle">{formatDateTime(e.at)}</span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[12.5px] text-muted">
                    <ActorCell e={e} />
                    <span className="text-line">•</span>
                    {RESOURCE_LABEL[e.resource] ?? e.resource}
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

function ActorCell({ e }: { e: AuditEventDto }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      <span className={`badge ${e.actorType === "USER" ? "badge-neutral" : "badge-accent"}`}>{ACTOR_LABEL[e.actorType]}</span>
      {e.actor && <span className="truncate text-[12.5px] text-muted">{e.actor.email ?? e.actor.name ?? "Không rõ"}</span>}
    </span>
  );
}
