import {
  ArrowLeftRight,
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

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  /** false = module not built yet; the page says so instead of showing data. */
  ready: boolean;
  needsAudit?: boolean;
};

export const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: "Cửa hàng",
    items: [
      { href: "/app/dashboard", label: "Tổng quan", icon: LayoutDashboard, ready: true },
      { href: "/app/inventory", label: "Kho hàng", icon: Package, ready: true },
      { href: "/app/products", label: "Sản phẩm", icon: Boxes, ready: true },
      { href: "/app/sales", label: "Bán hàng", icon: ReceiptText, ready: true },
    ],
  },
  {
    label: "Nhập hàng",
    items: [
      { href: "/app/suppliers", label: "Nhà cung cấp", icon: Truck, ready: true },
      { href: "/app/quotes", label: "Báo giá", icon: ReceiptText, ready: true },
      { href: "/app/orders", label: "Đơn nhập hàng", icon: ClipboardList, ready: true },
      { href: "/app/incoming", label: "Hàng đang về", icon: PackageOpen, ready: true },
      { href: "/app/disputes", label: "Tranh chấp", icon: Gavel, ready: true },
      { href: "/app/documents", label: "Chứng từ", icon: FileText, ready: true },
    ],
  },
  {
    label: "Trí tuệ AI",
    items: [
      { href: "/app/forecast", label: "Dự báo nhu cầu", icon: LineChart, ready: true },
      { href: "/app/forecast/recommendations", label: "Đề xuất nhập", icon: ClipboardCheck, ready: true },
      { href: "/app/forecast/risk", label: "Rủi ro tồn kho", icon: ShieldAlert, ready: true },
      { href: "/app/agent", label: "Trợ lý AI", icon: Bot, ready: false },
    ],
  },
  {
    label: "Tài chính",
    items: [
      { href: "/app/treasury", label: "Ngân sách", icon: Wallet, ready: false },
      { href: "/app/transactions", label: "Giao dịch", icon: ArrowLeftRight, ready: false },
    ],
  },
  {
    label: "Quản lý",
    items: [
      { href: "/app/audit", label: "Nhật ký", icon: ScrollText, ready: true, needsAudit: true },
      { href: "/app/settings", label: "Cài đặt", icon: Settings, ready: true },
    ],
  },
];

export const ALL_NAV = NAV_GROUPS.flatMap((g) => g.items.map((i) => ({ ...i, group: g.label })));

/** Mobile bottom bar: the daily jobs, plus "Menu" for everything else. */
export const BOTTOM_NAV = ["/app/dashboard", "/app/products", "/app/inventory", "/app/orders"];

export const isActive = (path: string, href: string) => path === href || path.startsWith(`${href}/`);
