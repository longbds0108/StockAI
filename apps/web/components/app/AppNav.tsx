"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Boxes, LayoutDashboard, ScrollText, Store } from "lucide-react";

const ITEMS = [
  { href: "/app/dashboard", label: "Tổng quan", icon: LayoutDashboard },
  { href: "/app/products", label: "Sản phẩm", icon: Boxes },
  { href: "/app/settings", label: "Cửa hàng", icon: Store },
  { href: "/app/audit", label: "Nhật ký", icon: ScrollText, ownerOnly: true },
];

export function AppNav({ isOwner, variant }: { isOwner: boolean; variant: "side" | "bottom" }) {
  const path = usePathname();
  const items = ITEMS.filter((i) => !i.ownerOnly || isOwner);
  if (variant === "bottom") {
    return (
      <nav aria-label="Điều hướng" className="fixed inset-x-0 bottom-0 z-40 border-t border-line-soft bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
        <ul className="grid" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
          {items.map(({ href, label, icon: Icon }) => {
            const active = path.startsWith(href);
            return (
              <li key={href}>
                <Link href={href} className={`flex h-16 flex-col items-center justify-center gap-1 text-[11.5px] font-[550] ${active ? "text-primary" : "text-muted"}`}>
                  <Icon size={20} strokeWidth={1.8} />
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    );
  }
  return (
    <nav aria-label="Điều hướng" className="mt-6">
      <ul className="space-y-1">
        {items.map(({ href, label, icon: Icon }) => {
          const active = path.startsWith(href);
          return (
            <li key={href}>
              <Link
                href={href}
                className={`flex h-11 items-center gap-3 rounded-[10px] px-3 text-[14.5px] font-[520] transition-colors ${
                  active ? "bg-blush text-primary-deep" : "text-ink/75 hover:bg-surface hover:text-ink"
                }`}
              >
                <Icon size={18} strokeWidth={1.8} />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
