"use client";

import { useI18n } from "@/lib/i18n/client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Bell, Check, ChevronDown, ChevronRight, LogOut, Menu as MenuIcon, Plus, Search, Settings, Store } from "lucide-react";
import { LogoMark } from "@/components/marketing/Logo";
import { Menu, menuItemClass } from "@/components/ui/Menu";
import { ALL_NAV, isActive } from "./nav";

export type ShellStore = { id: string; name: string; mode: "WEB2_VND" | "ARC_TESTNET"; isSynthetic: boolean; walletAddress?: string | null };
export type ShellUser = { email: string; roleLabel: string };

type Props = {
  stores: ShellStore[];
  store: ShellStore;
  user: ShellUser;
  signOut: () => Promise<void>;
  onOpenMenu: () => void;
};

export function Header({ stores, store, user, signOut, onOpenMenu }: Props) {
  const { t } = useI18n();
  const path = usePathname();
  return (
    <header className="sticky top-0 z-30 border-b border-line-soft bg-white/90 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-[1360px] items-center gap-2 px-3 sm:gap-3 sm:px-6 lg:px-8">
        <button onClick={onOpenMenu} className="icon-btn lg:hidden" aria-label={t("common.openMenu")}>
          <MenuIcon size={20} />
        </button>
        <Link href="/app/dashboard" className="lg:hidden" aria-label={t("common.backToOverview")}>
          <LogoMark size="sm" />
        </Link>

        <Breadcrumb path={path} />

        <form action="/app/products" role="search" className="relative ml-auto hidden min-w-0 max-w-[320px] flex-1 md:block">
          <label htmlFor="global-search" className="sr-only">{t("common.findAProduct")}</label>
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-subtle" />
          <input id="global-search" name="q" type="search" placeholder={t("nav.searchProductsSkuBarcode")} className="input h-9 pl-9 text-[13px]" />
        </form>

        <div className="ml-auto flex items-center gap-1 md:ml-0">
          {store.mode === "ARC_TESTNET" &&
            (store.walletAddress ? (
              <Link href="/app/treasury" className="badge badge-success badge-dot hidden xl:inline-flex" title={t("nav.ownerWallet", { walletAddress: store.walletAddress })}>
                {t("nav.arcTestnet")}{" "}<span className="font-mono">{store.walletAddress.slice(0, 6)}…{store.walletAddress.slice(-4)}</span>
              </Link>
            ) : (
              <span className="badge badge-neutral badge-dot hidden !text-subtle xl:inline-flex">{t("nav.arcTestnet2")}</span>
            ))}
          <StoreSwitcher stores={stores} store={store} />
          <Notifications />
          <Profile user={user} signOut={signOut} />
        </div>
      </div>
      {(store.isSynthetic || store.mode === "ARC_TESTNET") && (
        <div className="border-t border-line-soft bg-primary-light/60 px-4 py-1.5 text-center text-[12px] text-primary-deep sm:px-6">
          {store.isSynthetic && <span className="font-[560]">{t("nav.sampleDataSyntheticNotRealFigures")}{" "}</span>}
          {store.mode === "ARC_TESTNET" && <span>{t("nav.arcTestnetDemoModeTestUsdc")}</span>}
        </div>
      )}
    </header>
  );
}

/** Named sub-pages; any other path below a nav item is a record detail page. */
const SUB_PAGE: Record<string, string> = { "/app/inventory/import": "common.importFromCsv" };

function Breadcrumb({ path }: { path: string }) {
  const { t } = useI18n();
  const item = ALL_NAV.find((i) => isActive(path, i.href));
  if (!item) return <div className="hidden lg:block" />;
  const isDetail = path !== item.href;
  return (
    <nav aria-label={t("nav.location")} className="hidden shrink-0 items-center gap-1.5 whitespace-nowrap text-[13px] lg:flex">
      <span className="text-subtle">{t(item.group)}</span>
      <ChevronRight size={14} className="text-line" />
      {isDetail ? (
        <>
          <Link href={item.href} className="text-muted hover:text-ink">{t(item.label)}</Link>
          <ChevronRight size={14} className="text-line" />
          <span className="font-[560] text-ink">{t(SUB_PAGE[path] ?? "nav.details")}</span>
        </>
      ) : (
        <span className="font-[560] text-ink" aria-current="page">{t(item.label)}</span>
      )}
    </nav>
  );
}

function StoreSwitcher({ stores, store }: { stores: ShellStore[]; store: ShellStore }) {
  const { t } = useI18n();
  const router = useRouter();
  async function change(id: string) {
    if (id === store.id) return;
    const f = new FormData();
    f.set("storeId", id);
    await fetch("/app/switch", { method: "POST", body: f, credentials: "same-origin" });
    router.push("/app/dashboard");
    router.refresh();
  }
  return (
    <Menu
      label={t("nav.storeSwitchStore", { name: store.name })}
      triggerClassName="flex h-10 max-w-[180px] items-center gap-2 rounded-lg border border-line bg-white px-2.5 text-[13px] font-[560] shadow-[0_1px_2px_rgb(16_24_40/0.04)] transition-colors hover:bg-canvas sm:max-w-[220px]"
      trigger={
        <>
          <Store size={15} className="shrink-0 text-muted" />
          <span className="truncate">{store.name}</span>
          <ChevronDown size={14} className="shrink-0 text-subtle" />
        </>
      }
    >
      {(close) => (
        <div>
          <p className="px-2.5 pb-1 pt-1.5 text-[11px] font-[600] uppercase tracking-[0.06em] text-subtle">{t("nav.yourStores")}</p>
          {stores.map((s) => (
            <button
              key={s.id}
              onClick={() => {
                close();
                change(s.id);
              }}
              className={menuItemClass}
            >
              <span className="min-w-0 flex-1 truncate">{s.name}</span>
              {s.mode === "ARC_TESTNET" && <span className="badge badge-neutral">{t("nav.testnet")}</span>}
              {s.id === store.id && <Check size={15} className="text-primary" />}
            </button>
          ))}
          <div className="my-1 h-px bg-line-soft" />
          <Link href="/onboarding" onClick={close} className={`${menuItemClass} text-muted`}>
            <Plus size={15} />{" "}{t("nav.createAnotherStore")}
          </Link>
        </div>
      )}
    </Menu>
  );
}

function Notifications() {
  const { t } = useI18n();
  return (
    <Menu label={t("common.notifications")} trigger={<Bell size={18} />} panelClassName="w-80">
      {() => (
        <div className="px-3 py-6 text-center">
          <span className="mx-auto inline-flex h-10 w-10 items-center justify-center rounded-xl bg-canvas text-subtle ring-1 ring-line-soft">
            <Bell size={18} />
          </span>
          <p className="mt-3 text-[13.5px] font-[600]">{t("nav.noNotificationsYet")}</p>
          <p className="mx-auto mt-1 max-w-[230px] text-[12.5px] leading-relaxed text-muted">
            {t("nav.lowStockWarningsAndOrdersTo")}
          </p>
        </div>
      )}
    </Menu>
  );
}

function Profile({ user, signOut }: { user: ShellUser; signOut: () => Promise<void> }) {
  const { t } = useI18n();
  const initial = user.email.trim().charAt(0).toUpperCase();
  return (
    <Menu
      label={t("common.account")}
      triggerClassName="ml-0.5 inline-flex h-9 w-9 items-center justify-center rounded-full bg-ink text-[13px] font-[600] text-white ring-2 ring-white transition-shadow hover:ring-line"
      trigger={initial}
      panelClassName="w-64"
    >
      {(close) => (
        <div>
          <div className="px-2.5 pb-2 pt-1.5">
            <p className="truncate text-[13.5px] font-[600]">{user.email}</p>
            <p className="text-[12px] text-muted">{user.roleLabel}</p>
          </div>
          <div className="my-1 h-px bg-line-soft" />
          <Link href="/app/settings" onClick={close} className={menuItemClass}>
            <Settings size={15} className="text-muted" />{" "}{t("common.settings")}
          </Link>
          <form action={signOut}>
            <button className={menuItemClass}>
              <LogOut size={15} className="text-muted" />{" "}{t("common.signOut")}
            </button>
          </form>
        </div>
      )}
    </Menu>
  );
}
