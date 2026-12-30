"use client";

import { useI18n } from "@/lib/i18n/client";
import Link from "@/components/ui/Link";
import { usePathname } from "next/navigation";
import { Check, ChevronDown, ChevronRight, LogOut, Menu as MenuIcon, Plus, Search, Settings, Store, Wallet } from "lucide-react";
import { LogoMark } from "@/components/marketing/Logo";
import { LanguageToggle } from "@/components/ui/LanguageToggle";
import { Menu, menuItemClass } from "@/components/ui/Menu";
import { StoreBanner } from "./StoreBanner";
import { useSwitchStore } from "./switch-store";
import type { NavSection, NavTab } from "./nav";

export type ShellStore = { id: string; name: string; mode: "WEB2_VND" | "ARC_TESTNET"; isSynthetic: boolean; walletAddress?: string | null };
export type ShellUser = { email: string; roleLabel: string };

type Here = { section: NavSection; tab: NavTab } | null;
type Props = {
  here: Here;
  stores: ShellStore[];
  store: ShellStore;
  user: ShellUser;
  signOut: () => Promise<void>;
  onOpenMenu: () => void;
};

export function Header({ here, stores, store, user, signOut, onOpenMenu }: Props) {
  const { t, language } = useI18n();
  const path = usePathname();
  return (
    <header className="topbar">
      <div className="topbar__bar mx-auto max-w-[1312px]">
      <div className="flex h-16 items-center gap-2 px-3 sm:gap-3 sm:px-6 lg:h-[60px] lg:px-5">
        <button onClick={onOpenMenu} className="icon-btn lg:hidden" aria-label={t("common.openMenu")}>
          <MenuIcon size={20} />
        </button>
        <Link href="/app/dashboard" className="lg:hidden" aria-label={t("common.backToOverview")}>
          <LogoMark size="sm" />
        </Link>

        <Breadcrumb path={path} here={here} />

        <form action="/app/products" role="search" className="relative ml-auto hidden min-w-0 max-w-[320px] flex-1 md:block">
          <label htmlFor="global-search" className="sr-only">{t("common.findAProduct")}</label>
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-subtle" />
          <input id="global-search" name="q" type="search" placeholder={t("nav.searchProductsSkuBarcode")} className="input h-9 pl-9 text-[13px]" />
        </form>

        <div className="ml-auto flex min-w-0 items-center gap-1 md:ml-0">
          {store.mode === "ARC_TESTNET" &&
            (store.walletAddress ? (
              <Link href="/app/treasury" className="badge badge-success badge-dot hidden xl:inline-flex" title={t("nav.ownerWallet", { walletAddress: store.walletAddress })}>
                {t("nav.arcTestnet")}{" "}<span className="font-mono">{store.walletAddress.slice(0, 6)}…{store.walletAddress.slice(-4)}</span>
              </Link>
            ) : (
              <span className="badge badge-neutral badge-dot hidden !text-subtle xl:inline-flex">{t("nav.arcTestnet2")}</span>
            ))}
          <StoreSwitcher stores={stores} store={store} />
          <LanguageToggle language={language} label={t("region.language")} />
          <div className="shrink-0">
            <Profile user={user} walletAddress={store.walletAddress ?? null} signOut={signOut} />
          </div>
        </div>
      </div>
      <StoreBanner store={store} stores={stores} />
      </div>
    </header>
  );
}

/** Named sub-pages; any other path below a nav item is a record detail page. */
const SUB_PAGE: Record<string, string> = { "/app/inventory/import": "common.importFromCsv", "/app/orders/new": "common.createPurchaseOrder" };

function Breadcrumb({ path, here }: { path: string; here: Here }) {
  const { t } = useI18n();
  if (!here) return <div className="hidden lg:block" />;
  const { section, tab: item } = here;
  const isDetail = path !== item.href;
  return (
    <nav aria-label={t("nav.location")} className="hidden shrink-0 items-center gap-1.5 whitespace-nowrap text-[13px] lg:flex">
      {section.tabs.length > 1 && !(isDetail && section.tabs[0] === item) && section.label !== item.label && (
        <>
          <span className="text-subtle">{t(section.label)}</span>
          <ChevronRight size={14} className="text-line" />
        </>
      )}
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
  const change = useSwitchStore(store.id);
  return (
    <Menu
      label={t("nav.storeSwitchStore", { name: store.name })}
      triggerClassName="flex h-10 max-w-[min(100%,180px)] items-center gap-2 rounded-[11px] border border-line bg-white px-2.5 text-[13px] font-[560] shadow-[0_1px_2px_rgb(16_24_40/0.04)] transition-colors hover:bg-canvas sm:max-w-[220px]"
      panelClassName="w-72 max-sm:fixed max-sm:inset-x-3 max-sm:top-16 max-sm:w-auto"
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
          {[...stores].sort((a, b) => Number(a.isSynthetic) - Number(b.isSynthetic)).map((s) => (
            <button
              key={s.id}
              onClick={() => {
                close();
                change(s.id);
              }}
              className={menuItemClass}
            >
              <span className="min-w-0 flex-1 truncate">{s.name}</span>
              {s.isSynthetic && <span className="badge badge-warning">{t("nav.sample")}</span>}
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

function Profile({ user, walletAddress, signOut }: { user: ShellUser; walletAddress: string | null; signOut: () => Promise<void> }) {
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
          {walletAddress && (
            <Link href="/app/treasury#wallet" onClick={close} className={menuItemClass}>
              <Wallet size={15} className="text-muted" />{" "}{t("nav.myWallet")}<span className="ml-auto font-mono text-[12px] text-muted">{walletAddress.slice(0, 6)}…{walletAddress.slice(-4)}</span>
            </Link>
          )}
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
