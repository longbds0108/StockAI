"use client";

import { useI18n } from "@/lib/i18n/client";
import { Portal } from "@/components/ui/Portal";
import { useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu as MenuIcon, PanelLeftClose, PanelLeftOpen, X } from "lucide-react";
import { Logo, LogoMark } from "@/components/marketing/Logo";
import { ToastProvider } from "@/components/ui/Toast";
import { useModalBehaviour } from "@/components/ui/Drawer";
import { ALL_NAV, BOTTOM_NAV, NAV_GROUPS, isActive } from "./nav";
import { Header, type ShellStore, type ShellUser } from "./Header";

type Props = {
  initialCollapsed: boolean;
  stores: ShellStore[];
  store: ShellStore;
  user: ShellUser;
  canAudit: boolean;
  canFinance: boolean;
  signOut: () => Promise<void>;
  children: React.ReactNode;
};

export function AppShell({ initialCollapsed, stores, store, user, canAudit, canFinance, signOut, children }: Props) {
  const { t } = useI18n();
  const path = usePathname();
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const [drawer, setDrawer] = useState(false);
  const groups = NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => (!i.needsAudit || canAudit) && (!i.needsFinance || canFinance)) }));

  function toggle() {
    const next = !collapsed;
    setCollapsed(next);
    document.cookie = `stockai_sidebar=${next ? "1" : "0"}; path=/; max-age=31536000; samesite=lax`;
  }

  return (
    <ToastProvider>
      <div className="app-ui min-h-dvh bg-canvas" style={{ "--sb": collapsed ? "72px" : "240px" } as React.CSSProperties}>
        {/* Desktop sidebar */}
        <aside
          className="fixed inset-y-0 left-0 z-40 hidden flex-col border-r border-line-soft bg-white transition-[width] duration-200 ease-out lg:flex"
          style={{ width: "var(--sb)" }}
        >
          <div className={`flex h-16 shrink-0 items-center ${collapsed ? "justify-center" : "px-5"}`}>
            <Link href="/app/dashboard" aria-label={t("nav.stockaiBackToOverview")}>
              {collapsed ? <LogoMark /> : <Logo size="sm" />}
            </Link>
          </div>
          <nav aria-label={t("nav.mainNavigation")} className="flex-1 overflow-y-auto px-3 pb-4">
            {groups.map((g) => (
              <div key={g.label}>
                {collapsed ? <div className="mx-auto my-3 h-px w-6 bg-line-soft first:mt-1" /> : <p className="side-group">{t(g.label)}</p>}
                <ul className="space-y-0.5">
                  {g.items.map(({ href, label, icon: Icon, ready }) => (
                    <li key={href}>
                      <Link
                        href={href}
                        aria-current={isActive(path, href) ? "page" : undefined}
                        aria-label={collapsed ? t(label) : undefined}
                        data-tip={collapsed ? (ready ? t(label) : t("nav.comingSoon", { label: t(label) })) : undefined}
                        className={`side-link ${collapsed ? "justify-center px-0" : ""}`}
                      >
                        <Icon size={18} strokeWidth={1.8} className="shrink-0" />
                        {!collapsed && (
                          <>
                            <span className="truncate">{t(label)}</span>
                            {!ready && <span className="soon-dot">{t("nav.comingSoon2")}</span>}
                          </>
                        )}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
          <div className="border-t border-line-soft p-3">
            <button
              onClick={toggle}
              className={`side-link w-full ${collapsed ? "justify-center px-0" : ""}`}
              aria-label={collapsed ? t("nav.expandSidebar") : t("nav.collapseSidebar")}
              data-tip={collapsed ? t("nav.expand") : undefined}
            >
              {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
              {!collapsed && <span>{t("nav.collapse")}</span>}
            </button>
          </div>
        </aside>

        <div className="transition-[padding] duration-200 ease-out lg:pl-[var(--sb)]">
          <Header
            stores={stores}
            store={store}
            user={user}
            signOut={signOut}
            onOpenMenu={() => setDrawer(true)}
          />
          <main id="main" className="page-in mx-auto w-full max-w-[1360px] px-4 pb-28 pt-5 sm:px-6 sm:pt-6 lg:px-8 lg:pb-12 lg:pt-8" key={path}>
            {children}
          </main>
        </div>

        <MobileDrawer open={drawer} onClose={() => setDrawer(false)} groups={groups} path={path} storeName={store.name} />
        <BottomNav path={path} onMenu={() => setDrawer(true)} />
      </div>
    </ToastProvider>
  );
}

function MobileDrawer({ open, onClose, groups, path, storeName }: { open: boolean; onClose: () => void; groups: typeof NAV_GROUPS; path: string; storeName: string }) {
  const { t } = useI18n();
  const panel = useRef<HTMLDivElement>(null);
  useModalBehaviour(open, onClose, panel);
  if (!open) return null;
  return (
    <Portal>
    <div className="fixed inset-0 z-50 lg:hidden">
      <div className="fade-in absolute inset-0 bg-ink/30" onClick={onClose} aria-hidden />
      <div ref={panel} role="dialog" aria-modal="true" aria-label={t("nav.menu")} tabIndex={-1} className="drawer-left absolute inset-y-0 left-0 flex w-[84%] max-w-[320px] flex-col bg-white shadow-[var(--shadow-pop)] outline-none">
        <div className="flex h-16 items-center justify-between border-b border-line-soft px-4">
          <div className="min-w-0">
            <Logo size="sm" />
          </div>
          <button onClick={onClose} aria-label={t("nav.closeMenu")} className="icon-btn">
            <X size={20} />
          </button>
        </div>
        <p className="truncate px-5 pt-4 text-[12px] text-subtle">{t("nav.viewing")}{" "}<span className="font-[560] text-ink">{storeName}</span></p>
        <nav aria-label={t("nav.menu")} className="flex-1 overflow-y-auto px-3 pb-6">
          {groups.map((g) => (
            <div key={g.label}>
              <p className="side-group">{t(g.label)}</p>
              <ul className="space-y-0.5">
                {g.items.map(({ href, label, icon: Icon, ready }) => (
                  <li key={href}>
                    <Link href={href} onClick={onClose} aria-current={isActive(path, href) ? "page" : undefined} className="side-link h-11">
                      <Icon size={18} strokeWidth={1.8} />
                      <span>{t(label)}</span>
                      {!ready && <span className="soon-dot">{t("nav.comingSoon2")}</span>}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </div>
    </div>
    </Portal>
  );
}

function BottomNav({ path, onMenu }: { path: string; onMenu: () => void }) {
  const { t } = useI18n();
  const items = BOTTOM_NAV.map((href) => ALL_NAV.find((i) => i.href === href)!);
  const cell = "flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-[560] transition-colors";
  return (
    <nav aria-label={t("nav.quickNavigation")} className="fixed inset-x-0 bottom-0 z-40 border-t border-line-soft bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
      <ul className="grid grid-cols-5">
        {items.map(({ href, label, icon: Icon }) => {
          const active = isActive(path, href);
          return (
            <li key={href}>
              <Link href={href} aria-current={active ? "page" : undefined} className={`${cell} ${active ? "text-primary" : "text-subtle"}`}>
                <Icon size={21} strokeWidth={active ? 2 : 1.7} />
                {t(href === "/app/orders" ? "nav.orders" : label)}
              </Link>
            </li>
          );
        })}
        <li>
          <button onClick={onMenu} className={`${cell} w-full text-subtle`} aria-label={t("common.openMenu")}>
            <MenuIcon size={21} strokeWidth={1.7} />
            {t("nav.menu")}
          </button>
        </li>
      </ul>
    </nav>
  );
}
