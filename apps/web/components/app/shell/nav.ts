import {
  ArrowLeftRight,
  ChartColumn,
  Gavel,
  PackageOpen,
  Bot,
  Boxes,
  ClipboardCheck,
  ClipboardList,
  FileText,
  LayoutDashboard,
  LineChart,
  Package,
  ReceiptText,
  ScrollText,
  Settings,
  ShieldAlert,
  Truck,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import type { MessageKey } from "@/lib/i18n/core";

export type NavItem = {
  href: string;
  /** message key */
  label: MessageKey;
  icon: LucideIcon;
  /** false = module not built yet; the page says so instead of showing data. */
  ready: boolean;
  needsAudit?: boolean;
  needsFinance?: boolean;
};

export const NAV_GROUPS: { label: MessageKey; items: NavItem[] }[] = [
  {
    label: "common.store",
    items: [
      { href: "/app/dashboard", label: "common.overview", icon: LayoutDashboard, ready: true },
      { href: "/app/inventory", label: "common.inventory", icon: Package, ready: true },
      { href: "/app/products", label: "common.products", icon: Boxes, ready: true },
      { href: "/app/sales", label: "common.sales", icon: ReceiptText, ready: true },
    ],
  },
  {
    label: "nav.purchasing",
    items: [
      { href: "/app/suppliers", label: "nav.suppliers", icon: Truck, ready: true },
      { href: "/app/quotes", label: "common.quotes", icon: ReceiptText, ready: true },
      { href: "/app/orders", label: "common.purchaseOrders", icon: ClipboardList, ready: true },
      { href: "/app/incoming", label: "common.incomingGoods", icon: PackageOpen, ready: true },
      { href: "/app/disputes", label: "common.disputes", icon: Gavel, ready: true },
      { href: "/app/documents", label: "common.documents", icon: FileText, ready: true },
    ],
  },
  {
    label: "nav.aiInsights",
    items: [
      { href: "/app/forecast", label: "common.demandForecast", icon: LineChart, ready: true },
      { href: "/app/forecast/recommendations", label: "nav.orderSuggestions", icon: ClipboardCheck, ready: true },
      { href: "/app/forecast/risk", label: "common.stockRisk", icon: ShieldAlert, ready: true },
      { href: "/app/agent", label: "common.aiAssistant", icon: Bot, ready: true },
    ],
  },
  {
    label: "nav.finance",
    items: [
      { href: "/app/finance", label: "finance.finance", icon: ChartColumn, ready: true, needsFinance: true },
      { href: "/app/treasury", label: "common.budget", icon: Wallet, ready: false },
      { href: "/app/transactions", label: "common.transactions", icon: ArrowLeftRight, ready: false },
    ],
  },
  {
    label: "common.management",
    items: [
      { href: "/app/audit", label: "common.activityLog", icon: ScrollText, ready: true, needsAudit: true },
      { href: "/app/settings", label: "common.settings", icon: Settings, ready: true },
    ],
  },
];

export const ALL_NAV = NAV_GROUPS.flatMap((g) => g.items.map((i) => ({ ...i, group: g.label })));

/** Mobile bottom bar: the daily jobs, plus "Menu" for everything else. */
export const BOTTOM_NAV = ["/app/dashboard", "/app/products", "/app/inventory", "/app/orders"];

export const isActive = (path: string, href: string) => path === href || path.startsWith(`${href}/`);
