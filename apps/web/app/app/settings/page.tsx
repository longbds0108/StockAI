import { PageHeader } from "@/components/app/PageHeader";
import { MembersPanel } from "@/components/app/MembersPanel";
import { getAppContext } from "@/lib/server/active-store";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { listMembers } from "@/lib/server/services/members";
import { CATEGORY_LABEL, MODE_LABEL, ROLE_LABEL } from "@/lib/i18n/vi";

export const metadata = { title: "Cửa hàng · StockAI" };

export default async function SettingsPage() {
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "store.read");
  const canSeeMembers = hasPermission(access, "members.read");
  const members = canSeeMembers ? await listMembers(access) : [];

  return (
    <>
      <PageHeader title="Cửa hàng" subtitle="Thông tin cửa hàng và người có quyền truy cập." />
      <section className="app-card p-5 sm:p-6">
        <h2 className="text-[17px] font-[620]">Thông tin</h2>
        <dl className="mt-4 grid gap-4 text-[14.5px] sm:grid-cols-2">
          <div><dt className="text-muted">Tên</dt><dd className="font-[550]">{store.name}</dd></div>
          <div><dt className="text-muted">Loại hình</dt><dd className="font-[550]">{CATEGORY_LABEL[store.category as keyof typeof CATEGORY_LABEL]}</dd></div>
          <div><dt className="text-muted">Chế độ</dt><dd className="font-[550]">{MODE_LABEL[store.mode]}</dd></div>
          <div><dt className="text-muted">Vai trò của bạn</dt><dd className="font-[550]">{ROLE_LABEL[store.role]}</dd></div>
        </dl>
      </section>
      <section className="app-card mt-5 p-5 sm:p-6">
        <h2 className="text-[17px] font-[620]">Thành viên</h2>
        {canSeeMembers ? (
          <div className="mt-2">
            <MembersPanel storeId={store.id} members={members} canManage={hasPermission(access, "members.manage")} />
          </div>
        ) : (
          <p className="mt-2 text-[14px] text-muted">Chỉ chủ cửa hàng và quản lý xem được danh sách thành viên.</p>
        )}
      </section>
    </>
  );
}
