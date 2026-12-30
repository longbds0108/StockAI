"use client";

import { useI18n } from "@/lib/i18n/client";
import { Portal } from "@/components/ui/Portal";
import { useEffect, useRef, useState } from "react";
import Link from "@/components/ui/Link";
import { usePathname } from "next/navigation";
import { BookOpen, Menu as MenuIcon, PanelLeftClose, PanelLeftOpen, X } from "lucide-react";
import { LINKS } from "@/lib/links";
import { Logo, LogoMark } from "@/components/marketing/Logo";
import { CompanionProvider } from "@/components/app/companion/Companion";
import { RouterProgress, useHeading } from "@/lib/client/router";
import { Glide } from "@/components/ui/Glide";
import { ToastProvider } from "@/components/ui/Toast";
import { Opening, Waiting } from "@/components/app/truck/PageTruck";
import { TruckProvider } from "@/components/app/truck/TruckTrip";
import { useModalBehaviour } from "@/components/ui/Drawer";
import { BOTTOM_NAV, locate, NAV_SECTIONS, type NavSection } from "./nav";
import { Header, type ShellStore, type ShellUser } from "./Header";

type Props = {
  initialCollapsed: boolean;
  stores: ShellStore[];
  store: ShellStore;
  user: ShellUser;
  canAudit: boolean;
  canFinance: boolean;
  /** null: this person may not ask the assistant */
  assistant: { mode: "deepseek" | "mock" | null } | null;
  signOut: () => Promise<void>;
  children: React.ReactNode;
};

const HOME = "/app/dashboard";
/** the opening on the overview is over by then (workspace.css) */
const ENTER_MS = 1300;

export function AppShell({ initialCollapsed, stores, store, user, canAudit, canFinance, assistant, signOut, children }: Props) {
  const { t } = useI18n();
  const path = usePathname();
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const [drawer, setDrawer] = useState(false);
  const sections = NAV_SECTIONS.map((x) => ({ ...x, tabs: x.tabs.filter((i) => (!i.needsAudit || canAudit) && (!i.needsFinance || canFinance)) }));
  const here = locate(path, sections);
  // the shell stays while pages change, so this is the first page only; the opening is not played again
  const [enter, setEnter] = useState(path === HOME);
  const [opening, setOpening] = useState(true);
  useEffect(() => {
    const over = setTimeout(() => {
      setEnter(false);
      setOpening(false);
    }, ENTER_MS);
    return () => clearTimeout(over);
  }, []);

  function toggle() {
    const next = !collapsed;
    setCollapsed(next);
    document.cookie = `stockai_sidebar=${next ? "1" : "0"}; path=/; max-age=31536000; samesite=lax`;
  }

  return (
    <RouterProgress>
    <ToastProvider>
    <TruckProvider>
      <div className="app-ui ws ws-ground min-h-dvh" data-enter={enter || undefined} style={{ "--sb": collapsed ? "76px" : "236px" } as React.CSSProperties}>
        {opening && <Opening />}
        <Waiting />
        <WithCompanion store={store} assistant={assistant}>
        {/* Desktop sidebar */}
        <aside className="dock fixed bottom-3 left-3 top-3 z-40 hidden flex-col transition-[width] duration-300 ease-[var(--ease)] lg:flex" style={{ width: "var(--sb)" }}>
          <div className={`flex h-[4.5rem] shrink-0 items-center ${collapsed ? "justify-center" : "px-6"}`}>
            <Link href={HOME} aria-label={t("nav.stockaiBackToOverview")}>
              {collapsed ? <LogoMark /> : <Logo size="sm" />}
            </Link>
          </div>
          <nav aria-label={t("nav.mainNavigation")} className={`flex-1 px-3 pb-4 ${collapsed ? "" : "overflow-y-auto"}`}>
            <Sections sections={sections} here={here?.section ?? null} collapsed={collapsed} />
          </nav>
          <div className="space-y-1 border-t border-line-soft p-3">
            <GuideLink collapsed={collapsed} />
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

        <div className="transition-[padding] duration-300 ease-[var(--ease)] lg:pl-[calc(var(--sb)+0.75rem)]">
          <Header
            here={here}
            stores={stores}
            store={store}
            user={user}
            signOut={signOut}
            onOpenMenu={() => setDrawer(true)}
          />
          <main id="main" className="mx-auto w-full max-w-[1360px] px-4 pb-28 pt-5 sm:px-6 sm:pt-6 lg:pb-12">
            {/* outside the changing part, so that the mark slides from tab to tab */}
            {here && here.tab.href === path && here.section.tabs.length > 1 && <SectionTabs key={here.section.label} section={here.section} path={path} />}
            <Stage key={path}>{children}</Stage>
          </main>
        </div>

        <MobileDrawer open={drawer} onClose={() => setDrawer(false)} sections={sections} here={here?.section ?? null} storeName={store.name} />
        <BottomNav sections={sections} here={here?.section ?? null} onMenu={() => setDrawer(true)} />
        </WithCompanion>
      </div>
    </TruckProvider>
    </ToastProvider>
    </RouterProgress>
  );
}

/** The changing part of the shell. A page that is being left steps back until the next one is there. */
function Stage({ children }: { children: React.ReactNode }) {
  return <div className="stage" data-leaving={useHeading() !== null || undefined}>{children}</div>;
}

/** The menu. Its mark goes to a section as soon as a page of it is asked for. */
function Sections({ sections, here, collapsed }: { sections: NavSection[]; here: NavSection | null; collapsed: boolean }) {
  const heading = useHeading();
  const at = sections.indexOf((heading && locate(heading.split(/[?#]/)[0]!, sections)?.section) || here!);
  return (
    <ul className="relative space-y-1 pt-1">
      <li aria-hidden className="dock-mark !mt-0" style={{ "--at": Math.max(0, at), opacity: at < 0 ? 0 : undefined } as React.CSSProperties} />
      {sections.map((x) => (
        <li key={x.label}>
          <SectionLink section={x} active={here === x} collapsed={collapsed} />
        </li>
      ))}
    </ul>
  );
}

/** The assistant that goes along from page to page. Without the permission to ask it there is none. */
function WithCompanion({ store, assistant, children }: Pick<Props, "store" | "assistant" | "children">) {
  if (!assistant) return children;
  return (
    <CompanionProvider store={store} mode={assistant.mode}>
      {children}
    </CompanionProvider>
  );
}

/** Opens the section at its first page; the other pages are tabs there. */
function SectionLink({ section, active, collapsed }: { section: NavSection; active: boolean; collapsed: boolean }) {
  const { t } = useI18n();
  const { icon: Icon } = section;
  return (
    <Link
      href={section.tabs[0]!.href}
      aria-current={active ? "page" : undefined}
      aria-label={collapsed ? t(section.label) : undefined}
      data-tip={collapsed ? t(section.label) : undefined}
      className={`side-link ${collapsed ? "justify-center px-0" : ""}`}
    >
      <Icon size={18} strokeWidth={1.8} className="shrink-0" />
      {!collapsed && <span className="truncate">{t(section.label)}</span>}
    </Link>
  );
}

/** The user guide, in its own tab so that the work here stays open. */
function GuideLink({ collapsed = false, className = "" }: { collapsed?: boolean; className?: string }) {
  const { t } = useI18n();
  return (
    <a href={LINKS.docs} target="_blank" rel="noopener" aria-label={collapsed ? t("docs.title") : undefined} data-tip={collapsed ? t("docs.title") : undefined} className={`side-link ${collapsed ? "justify-center px-0" : ""} ${className}`}>
      <BookOpen size={18} strokeWidth={1.8} className="shrink-0" />
      {!collapsed && <span className="truncate">{t("docs.title")}</span>}
    </a>
  );
}

/** The pages of one section, side by side. Plain links, so they work without JavaScript. */
function SectionTabs({ section, path }: { section: NavSection; path: string }) {
  const { t } = useI18n();
  return (
    <Glide aria-label={t(section.label)} className="tabs mb-5">
      {section.tabs.map((x) => (
        <Link key={x.href} href={x.href} aria-current={x.href === path ? "page" : undefined} className="tab">
          {t(x.label)}
        </Link>
      ))}
    </Glide>
  );
}

function MobileDrawer({ open, onClose, sections, here, storeName }: { open: boolean; onClose: () => void; sections: NavSection[]; here: NavSection | null; storeName: string }) {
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
          {sections.map((x) => (
            <div key={x.label} className="py-0.5">
              <Link href={x.tabs[0]!.href} onClick={onClose} aria-current={here === x ? "page" : undefined} className="side-link h-11">
                <x.icon size={18} strokeWidth={1.8} />
                <span>{t(x.label)}</span>
              </Link>
              {x.tabs.length > 1 && (
                <p className="flex flex-wrap gap-x-4 pb-1 pl-11 pr-2">
                  {x.tabs.slice(1).map((tab) => (
                    <Link key={tab.href} href={tab.href} onClick={onClose} className="py-2 text-[13px] text-muted hover:text-ink">
                      {t(tab.label)}
                    </Link>
                  ))}
                </p>
              )}
            </div>
          ))}
          <GuideLink className="h-11" />
        </nav>
      </div>
    </div>
    </Portal>
  );
}

function BottomNav({ sections, here, onMenu }: { sections: NavSection[]; here: NavSection | null; onMenu: () => void }) {
  const { t } = useI18n();
  const items = BOTTOM_NAV.map((label) => sections.find((x) => x.label === label)!);
  const cell = "flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-[560] transition-colors";
  return (
    <nav aria-label={t("nav.quickNavigation")} className="fixed inset-x-0 bottom-0 z-40 rounded-t-[20px] border-t border-line-soft bg-white pb-[env(safe-area-inset-bottom)] shadow-[0_-10px_28px_-20px_rgb(16_24_40/0.35)] lg:hidden">
      <ul className="grid grid-cols-5">
        {items.map((x) => {
          const { label, icon: Icon } = x;
          const active = here === x;
          return (
            <li key={label}>
              <Link href={x.tabs[0]!.href} aria-current={active ? "page" : undefined} className={`${cell} ${active ? "text-primary-deep" : "text-subtle"}`}>
                <span className={`inline-flex h-7 w-12 items-center justify-center rounded-full transition-colors duration-200 ${active ? "bg-primary-light text-primary" : ""}`}><Icon size={20} strokeWidth={active ? 2 : 1.7} /></span>
                {t(label)}
              </Link>
            </li>
          );
        })}
        <li>
          <button onClick={onMenu} className={`${cell} w-full text-subtle`} aria-label={t("common.openMenu")}>
            <span className="inline-flex h-7 w-12 items-center justify-center"><MenuIcon size={20} strokeWidth={1.7} /></span>
            {t("nav.menu")}
          </button>
        </li>
      </ul>
    </nav>
  );
}
