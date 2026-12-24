import { PageHeader } from "@/components/app/PageHeader";
import { getAppContext } from "@/lib/server/active-store";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { listAudit } from "@/lib/server/services/audit";
import { AUDIT_ACTION_LABEL, formatDateTime } from "@/lib/i18n/vi";

export const metadata = { title: "Nhật ký · StockAI" };

export default async function AuditPage() {
  const { actor, store } = await getAppContext();
  const read = await requireStoreAccess(actor, store.id, "store.read");
  if (!hasPermission(read, "audit.read")) {
    return (
      <>
        <PageHeader title="Nhật ký" />
        <p className="app-card p-6 text-[14.5px] text-muted">Chỉ chủ cửa hàng xem được nhật ký hoạt động.</p>
      </>
    );
  }
  const access = await requireStoreAccess(actor, store.id, "audit.read");
  const { items } = await listAudit(access, { limit: 100 });

  return (
    <>
      <PageHeader title="Nhật ký" subtitle="Mọi thay đổi được ghi lại và không thể sửa hoặc xóa." />
      <div className="app-card overflow-hidden">
        <ul className="divide-y divide-line-soft">
          {items.map((e) => (
            <li key={e.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3.5 sm:px-5">
              <span className="text-[15px] font-[550]">{AUDIT_ACTION_LABEL[e.action] ?? e.action}</span>
              <span className="text-[13px] text-muted">{e.actor?.email ?? "Hệ thống"}</span>
              <span className="ml-auto text-[13px] tabular-nums text-muted">{formatDateTime(e.at)}</span>
              {e.afterHash && <span className="w-full truncate font-mono text-[11px] text-subtle">hash {e.afterHash.slice(0, 16)}…</span>}
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
