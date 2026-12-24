import Link from "next/link";
import { Bell, Bot, CircleDashed, Database, KeyRound, LogOut, Plug, Store, Users, type LucideIcon } from "lucide-react";
import { MembersPanel } from "@/components/app/MembersPanel";
import { PasskeyManager } from "@/components/app/PasskeyManager";
import { getDb } from "@/lib/server/db";
import { getActor } from "@/lib/server/auth/actor";
import { PageHeader } from "@/components/ui/PageHeader";
import { getAppContext } from "@/lib/server/active-store";
import { signOut } from "@/lib/server/auth/auth";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { listMembers } from "@/lib/server/services/members";
import { CATEGORY_LABEL, MODE_LABEL, ROLE_LABEL, formatDateTime } from "@/lib/i18n/vi";

export const metadata = { title: "Cài đặt · StockAI" };

const TABS: { key: string; label: string; icon: LucideIcon; soon?: string }[] = [
  { key: "store", label: "Cửa hàng", icon: Store },
  { key: "team", label: "Thành viên và quyền", icon: Users },
  { key: "notifications", label: "Thông báo", icon: Bell, soon: "M6" },
  { key: "ai", label: "Trợ lý AI", icon: Bot, soon: "M2–M5" },
  { key: "security", label: "Bảo mật", icon: KeyRound },
  { key: "integrations", label: "Tích hợp", icon: Plug, soon: "M5" },
  { key: "privacy", label: "Dữ liệu và quyền riêng tư", icon: Database, soon: "M6" },
];

const ROLE_SCOPE: Record<keyof typeof ROLE_LABEL, string> = {
  OWNER: "Toàn quyền: thành viên, nhật ký, ngân sách và mọi thao tác.",
  MANAGER: "Sửa sản phẩm, quản lý nhà cung cấp, duyệt báo giá, xem thành viên.",
  STAFF: "Thêm sản phẩm, kiểm kê, nhận hàng, tạo đơn nhập.",
  VIEWER: "Chỉ xem dữ liệu, không thay đổi gì.",
};

/** Removes one of the signed-in user's own passkeys (never another user's). */
async function removePasskey(credentialID: string) {
  "use server";
  const actor = await getActor();
  if (!actor) return;
  const db = getDb();
  const own = await db.authenticator.findFirst({ where: { credentialID, userId: actor.userId } });
  if (!own) return;
  await db.$transaction([
    db.authenticator.delete({ where: { userId_credentialID: { userId: actor.userId, credentialID } } }),
    db.account.deleteMany({ where: { userId: actor.userId, provider: "passkey", providerAccountId: own.providerAccountId } }),
  ]);
}

async function doSignOut() {
  "use server";
  await signOut({ redirectTo: "/" });
}

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "store.read");
  const { tab: raw } = await searchParams;
  const tab = TABS.find((t) => t.key === raw) ?? TABS[0]!;
  const canSeeMembers = hasPermission(access, "members.read");
  const members = tab.key === "team" && canSeeMembers ? await listMembers(access) : [];
  const [passkeys, accounts] =
    tab.key === "security"
      ? await Promise.all([
          getDb().authenticator.findMany({ where: { userId: actor.userId }, orderBy: { createdAt: "asc" } }),
          getDb().account.findMany({ where: { userId: actor.userId }, select: { provider: true } }),
        ])
      : [[], []];
  const methods = [
    "Email",
    ...(accounts.some((a) => a.provider === "google") ? ["Google"] : []),
    ...(passkeys.length ? ["Passkey"] : []),
  ];

  return (
    <>
      <PageHeader title="Cài đặt" subtitle="Thông tin cửa hàng, thành viên và tài khoản của bạn." />
      <nav aria-label="Mục cài đặt" className="tabs -mx-4 mb-6 px-4 sm:mx-0 sm:px-0">
        {TABS.map((t) => (
          <Link key={t.key} href={t.key === "store" ? "/app/settings" : `/app/settings?tab=${t.key}`} aria-current={t.key === tab.key ? "page" : undefined} className="tab">
            <t.icon size={15} />
            {t.label}
            {t.soon && <span className="text-[10.5px] font-[500] text-subtle">· sắp có</span>}
          </Link>
        ))}
      </nav>

      {tab.key === "store" && (
        <section className="app-card max-w-3xl">
          <div className="card-head">
            <h2 className="card-title">Thông tin cửa hàng</h2>
          </div>
          <dl className="grid gap-x-6 gap-y-5 px-5 py-5 text-[13.5px] sm:grid-cols-2 sm:px-6">
            <Item label="Tên cửa hàng" value={store.name} />
            <Item label="Loại hình" value={CATEGORY_LABEL[store.category as keyof typeof CATEGORY_LABEL]} />
            <Item label="Chế độ" value={MODE_LABEL[store.mode]} />
            <Item label="Múi giờ" value={store.timezone === "Asia/Ho_Chi_Minh" ? "Giờ Việt Nam (GMT+7)" : store.timezone} />
            <Item label="Vai trò của bạn" value={ROLE_LABEL[store.role]} />
            <Item label="Ngày tạo" value={formatDateTime(store.createdAt)} />
            {store.isSynthetic && <Item label="Dữ liệu" value="Dữ liệu mẫu (synthetic)" />}
          </dl>
        </section>
      )}

      {tab.key === "team" && (
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
          <section className="app-card">
            <div className="card-head">
              <h2 className="card-title">Thành viên</h2>
              {canSeeMembers && <span className="text-[12px] text-muted">{members.filter((m) => m.active).length} đang hoạt động</span>}
            </div>
            <div className="px-5 pb-5 sm:px-6">
              {canSeeMembers ? (
                <MembersPanel storeId={store.id} members={members} canManage={hasPermission(access, "members.manage")} />
              ) : (
                <p className="py-5 text-[13.5px] text-muted">Chỉ chủ cửa hàng và quản lý xem được danh sách thành viên.</p>
              )}
            </div>
          </section>
          <section className="app-card self-start">
            <div className="card-head">
              <h2 className="card-title">Quyền theo vai trò</h2>
            </div>
            <ul className="divide-y divide-line-soft">
              {(Object.keys(ROLE_SCOPE) as (keyof typeof ROLE_SCOPE)[]).map((r) => (
                <li key={r} className="px-5 py-3">
                  <p className="text-[13px] font-[600]">{ROLE_LABEL[r]}</p>
                  <p className="mt-0.5 text-[12.5px] leading-relaxed text-muted">{ROLE_SCOPE[r]}</p>
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}

      {tab.key === "security" && (
        <div className="max-w-3xl space-y-5">
          <section className="app-card">
            <div className="card-head">
              <h2 className="card-title">Tài khoản và đăng nhập</h2>
            </div>
            <dl className="grid gap-x-6 gap-y-5 px-5 py-5 text-[13.5px] sm:grid-cols-2 sm:px-6">
              <Item label="Email" value={actor.email ?? "—"} />
              <Item label="Cách đăng nhập đang dùng được" value={methods.join(", ")} />
              <Item label="Thời hạn phiên" value="30 ngày, hết hạn thì cần đăng nhập lại" />
              <Item label="Ví blockchain" value="Không cần cho cửa hàng VND" />
            </dl>
            <div className="flex justify-end border-t border-line-soft px-5 py-3.5 sm:px-6">
              <form action={doSignOut}>
                <button className="btn btn-ghost">
                  <LogOut size={16} /> Đăng xuất
                </button>
              </form>
            </div>
          </section>
          <section className="app-card">
            <div className="card-head">
              <h2 className="card-title">Passkey</h2>
              <span className="text-[12px] text-muted">{passkeys.length} passkey</span>
            </div>
            <div className="px-5 py-5 sm:px-6">
              <PasskeyManager
                remove={removePasskey}
                passkeys={passkeys.map((p) => ({
                  id: p.credentialID,
                  deviceType: p.credentialDeviceType,
                  backedUp: p.credentialBackedUp,
                  createdAt: p.createdAt.toISOString(),
                  createdLabel: formatDateTime(p.createdAt.toISOString()),
                }))}
              />
            </div>
          </section>
        </div>
      )}

      {tab.soon && (
        <section className="app-card max-w-3xl">
          <div className="flex flex-col items-center px-6 py-14 text-center">
            <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-canvas text-subtle ring-1 ring-line-soft">
              <CircleDashed size={20} />
            </span>
            <h2 className="mt-4 text-[15px] font-[620]">{tab.label} chưa có cài đặt</h2>
            <p className="mt-1 max-w-sm text-[13px] text-muted">Mục này sẽ hoạt động ở giai đoạn {tab.soon}. Hiện chưa có tùy chọn nào để thay đổi.</p>
          </div>
        </section>
      )}
    </>
  );
}

function Item({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[12px] font-[540] text-subtle">{label}</dt>
      <dd className="mt-1 font-[560] text-ink">{value}</dd>
    </div>
  );
}
