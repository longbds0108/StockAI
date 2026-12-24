import Link from "next/link";
import { LogOut, Plus } from "lucide-react";
import { Logo } from "@/components/marketing/Logo";
import { AppNav } from "@/components/app/AppNav";
import { StoreSwitcher } from "@/components/app/StoreSwitcher";
import { getAppContext } from "@/lib/server/active-store";
import { signOut } from "@/lib/server/auth/auth";
import { MODE_LABEL, ROLE_LABEL } from "@/lib/i18n/vi";

async function doSignOut() {
  "use server";
  await signOut({ redirectTo: "/" });
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { actor, stores, store } = await getAppContext();
  const isOwner = store.role === "OWNER";

  return (
    <div lang="vi" className="min-h-dvh bg-surface/70">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 hidden w-[264px] flex-col border-r border-line-soft bg-white px-4 py-5 lg:flex">
        <Link href="/app/dashboard" className="px-2">
          <Logo size="sm" />
        </Link>
        <div className="mt-6">
          <StoreSwitcher stores={stores} activeId={store.id} />
          <Link href="/onboarding" className="mt-2 inline-flex items-center gap-1.5 px-1 text-[13px] text-muted hover:text-ink">
            <Plus size={14} /> Tạo cửa hàng khác
          </Link>
        </div>
        <AppNav isOwner={isOwner} variant="side" />
        <div className="mt-auto border-t border-line-soft pt-4">
          <p className="truncate px-2 text-[13px] font-[550] text-ink">{actor.email}</p>
          <p className="px-2 text-[12px] text-muted">{ROLE_LABEL[store.role]}</p>
          <form action={doSignOut} className="mt-2">
            <button className="flex h-10 w-full items-center gap-2 rounded-[10px] px-2 text-[14px] text-muted hover:bg-surface hover:text-ink">
              <LogOut size={16} /> Đăng xuất
            </button>
          </form>
        </div>
      </aside>

      {/* Mobile top bar */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-line-soft bg-white/95 px-4 backdrop-blur lg:hidden">
        <Logo size="sm" />
        <div className="min-w-0 flex-1 max-w-[220px]">
          <StoreSwitcher stores={stores} activeId={store.id} />
        </div>
      </header>

      <div className="pb-24 lg:pb-10 lg:pl-[264px]">
        <div className="mx-auto max-w-[1100px] px-4 pt-6 sm:px-6 lg:px-10 lg:pt-10">
          {(store.isSynthetic || store.mode === "ARC_TESTNET") && (
            <div className="mb-5 flex flex-wrap gap-2">
              {store.isSynthetic && <span className="badge badge-accent">Dữ liệu mẫu (synthetic)</span>}
              {store.mode === "ARC_TESTNET" && <span className="badge badge-neutral">{MODE_LABEL.ARC_TESTNET} · USDC test, không phải tiền thật</span>}
            </div>
          )}
          {children}
        </div>
      </div>

      <AppNav isOwner={isOwner} variant="bottom" />
    </div>
  );
}
