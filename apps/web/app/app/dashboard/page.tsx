import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Boxes,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  LineChart,
  PackageMinus,
  PackagePlus,
  PieChart,
  ScanLine,
  Sparkles,
  TrendingUp,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { MetricCard } from "@/components/ui/MetricCard";
import { PageHeader } from "@/components/ui/PageHeader";
import { getAppContext } from "@/lib/server/active-store";
import { getDb } from "@/lib/server/db";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { getOwnerWallet } from "@/lib/server/services/owner-wallet";
import { CATEGORY_LABEL } from "@/lib/i18n/vi";

export const metadata = { title: "Tổng quan · StockAI" };

const TODAY = () =>
  new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date());

export default async function DashboardPage() {
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "store.read");
  const db = getDb();
  const [active, inactive, members, withEstimate] = await Promise.all([
    db.product.count({ where: { storeId: access.storeId, active: true } }),
    db.product.count({ where: { storeId: access.storeId, active: false } }),
    db.membership.count({ where: { storeId: access.storeId, active: true } }),
    db.product.count({ where: { storeId: access.storeId, active: true, estimatedDailySales: { not: null } } }),
  ]);
  const [stock] = await db.$queryRaw<{ counted: number; low: number; unknown: number }[]>`
    SELECT COUNT(b.product_id)::int AS counted,
           COUNT(*) FILTER (WHERE b.on_hand <= p.safety_stock)::int AS low,
           COUNT(*) FILTER (WHERE b.product_id IS NULL)::int AS unknown
      FROM products p LEFT JOIN inventory_balances b ON b.product_id = p.id AND b.store_id = p.store_id
     WHERE p.store_id = ${access.storeId}::uuid AND p.active`;
  const counted = stock?.counted ?? 0;
  const canCreate = hasPermission(access, "product.create");
  const arcOwner = store.mode === "ARC_TESTNET" && hasPermission(access, "treasury.manage");
  const ownerWallet = arcOwner ? await getOwnerWallet(access) : null;

  const steps: { done: boolean; label: string; note: string; href?: string; soon?: boolean }[] = [
    { done: true, label: "Tạo cửa hàng", note: CATEGORY_LABEL[store.category as keyof typeof CATEGORY_LABEL] },
    { done: active >= 1, label: "Thêm sản phẩm bán chạy", note: `${active} / 20 sản phẩm gợi ý`, href: "/app/products" },
    {
      done: active > 0 && withEstimate === active,
      label: "Nhập ước lượng bán mỗi ngày",
      note: active ? `${withEstimate} / ${active} sản phẩm đã có ước lượng` : "Cần có sản phẩm trước",
      href: active ? "/app/products" : undefined,
    },
    ...(arcOwner
      ? [{ done: Boolean(ownerWallet), label: "Tạo ví Arc Testnet (Circle)", note: ownerWallet ? "Đã có ví chủ cửa hàng" : "Dùng passkey, không gửi giao dịch", href: "/app/treasury" }]
      : []),
    {
      done: active > 0 && counted === active,
      label: "Nhập số tồn đầu và kiểm kê nhanh",
      note: active ? `${counted} / ${active} sản phẩm đã có số tồn` : "Cần có sản phẩm trước",
      href: active ? "/app/inventory?filter=unknown" : undefined,
    },
    { done: false, label: "Thêm nhà cung cấp và báo giá", note: "Có ở giai đoạn M3", soon: true },
  ];
  const doneCount = steps.filter((s) => s.done).length;

  return (
    <>
      <PageHeader
        title={store.name}
        subtitle={<span className="capitalize-first">{TODAY()} · {CATEGORY_LABEL[store.category as keyof typeof CATEGORY_LABEL]}</span>}
      />

      {/* Quick actions: big, thumb-friendly tiles on mobile */}
      <section aria-label="Thao tác nhanh" className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <QuickAction icon={PackagePlus} label="Thêm sản phẩm" href={canCreate ? "/app/products?new=1" : undefined} />
        <QuickAction icon={ScanLine} label="Quét hóa đơn" soon="M1" />
        <QuickAction icon={ClipboardCheck} label="Kiểm kê" href="/app/inventory?filter=stale" />
        <QuickAction icon={ClipboardList} label="Tạo đơn nhập" soon="M3" />
      </section>

      <section aria-label="Chỉ số chính" className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <MetricCard icon={Wallet} label="Giá trị tồn kho" value="—" muted note="Cần giá nhập từ đơn nhập hàng (M3)" />
            <MetricCard icon={Boxes} label="Sản phẩm đang bán" value={String(active)} note={inactive ? `${inactive} sản phẩm ngừng bán` : `${members} thành viên trong cửa hàng`} />
            {counted > 0 ? (
              <MetricCard icon={PackageMinus} label="Sắp hết hàng" value={String(stock?.low ?? 0)} note={stock?.unknown ? `${stock.unknown} sản phẩm chưa có số tồn` : "tồn ≤ mức tồn an toàn"} />
            ) : (
              <MetricCard icon={PackageMinus} label="Sắp hết hàng" value="—" muted note="Chưa có số tồn: hãy kiểm kê" />
            )}
            <MetricCard icon={ClipboardList} label="Đơn nhập chờ xử lý" value="—" muted note="Có ở giai đoạn M3" />
          </section>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-5">

          <section aria-label="Biểu đồ" className="grid gap-5 md:grid-cols-2">
            <ChartPlaceholder icon={TrendingUp} title="Xu hướng bán hàng" need="Cần dữ liệu bán hàng (nhập CSV hoặc ghi tay, M1)." />
            <ChartPlaceholder icon={PieChart} title="Phân bổ tồn kho" need="Biểu đồ phân bổ tồn kho có ở giai đoạn M2." />
            <ChartPlaceholder icon={LineChart} title="Dự báo nhu cầu" need="Cần số tồn kho; dự báo có ở giai đoạn M2." />
            <ChartPlaceholder icon={BarChart3} title="Chi phí nhập hàng" need="Cần đơn nhập hàng (M3)." />
          </section>
        </div>

        <aside className="space-y-5">
          <section className="app-card">
            <div className="card-head">
              <h2 className="card-title">Việc cần làm trước</h2>
              <span className="text-[12px] font-[560] text-muted">
                {doneCount}/{steps.length}
              </span>
            </div>
            <div className="px-5 pt-4">
              <div className="h-1.5 overflow-hidden rounded-full bg-canvas" role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={doneCount} aria-label="Tiến độ thiết lập">
                <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${(doneCount / steps.length) * 100}%` }} />
              </div>
            </div>
            <ol className="px-2 py-2">
              {steps.map((s) => {
                const body = (
                  <>
                    {s.done ? (
                      <CheckCircle2 size={19} className="mt-0.5 shrink-0 text-success" />
                    ) : (
                      <span className={`mt-0.5 h-[19px] w-[19px] shrink-0 rounded-full border-[1.5px] ${s.soon ? "border-dashed border-line" : "border-subtle"}`} />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className={`block text-[13.5px] font-[560] ${s.done ? "text-muted line-through decoration-line" : s.soon ? "text-muted" : "text-ink"}`}>{s.label}</span>
                      <span className="block text-[12px] text-subtle">{s.note}</span>
                    </span>
                    {s.href && !s.done && <ArrowRight size={16} className="mt-0.5 shrink-0 text-primary" />}
                  </>
                );
                return (
                  <li key={s.label}>
                    {s.href && !s.done ? (
                      <Link href={s.href} className="flex gap-3 rounded-lg px-3 py-2.5 transition-colors hover:bg-canvas">
                        {body}
                      </Link>
                    ) : (
                      <div className="flex gap-3 px-3 py-2.5">{body}</div>
                    )}
                  </li>
                );
              })}
            </ol>
          </section>

          <section className="app-card">
            <div className="card-head">
              <h2 className="card-title flex items-center gap-2">
                <Sparkles size={16} className="text-primary" /> Đề xuất của AI
              </h2>
            </div>
            <ul className="divide-y divide-line-soft">
              {[
                { icon: PackagePlus, label: "Sản phẩm cần nhập thêm" },
                { icon: AlertTriangle, label: "Sản phẩm tồn kho quá cao" },
                { icon: CalendarClock, label: "Sản phẩm sắp hết hạn" },
                { icon: ClipboardList, label: "Đơn hàng cần phê duyệt" },
              ].map(({ icon: Icon, label }) => (
                <li key={label} className="flex items-center gap-3 px-5 py-3">
                  <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-canvas text-subtle ring-1 ring-line-soft">
                    <Icon size={15} />
                  </span>
                  <span className="flex-1 text-[13px] text-muted">{label}</span>
                  <span className="text-[12px] text-subtle">Chưa có dữ liệu</span>
                </li>
              ))}
            </ul>
            <p className="border-t border-line-soft px-5 py-3 text-[12px] leading-relaxed text-subtle">
              Đề xuất chỉ xuất hiện khi có số tồn kho thật. StockAI không tự tạo đề xuất khi thiếu dữ liệu.
            </p>
          </section>
        </aside>
      </div>
    </>
  );
}

function QuickAction({ icon: Icon, label, href, soon }: { icon: LucideIcon; label: string; href?: string; soon?: string }) {
  const inner = (
    <>
      <span className={`inline-flex h-10 w-10 items-center justify-center rounded-xl ${href ? "bg-primary-light text-primary" : "bg-canvas text-subtle ring-1 ring-line-soft"}`}>
        <Icon size={19} strokeWidth={1.8} />
      </span>
      <span className="min-w-0">
        <span className={`block text-[13.5px] font-[600] ${href ? "text-ink" : "text-muted"}`}>{label}</span>
        <span className="block text-[11.5px] text-subtle">{href ? "Mở ngay" : `Sắp có · ${soon}`}</span>
      </span>
    </>
  );
  const cls = "app-card flex min-h-[68px] items-center gap-3 p-3.5 sm:p-4";
  return href ? (
    <Link href={href} className={`${cls} transition-[box-shadow,border-color] duration-200 hover:border-primary-soft/60 hover:shadow-[0_4px_14px_-6px_rgb(244_81_44/0.25)]`}>
      {inner}
    </Link>
  ) : (
    <div className={`${cls} border-dashed shadow-none`} aria-disabled="true">
      {inner}
    </div>
  );
}

function ChartPlaceholder({ icon: Icon, title, need }: { icon: LucideIcon; title: string; need: string }) {
  return (
    <section className="app-card flex flex-col">
      <div className="card-head">
        <h2 className="card-title">{title}</h2>
        <span className="badge badge-neutral">Chưa có dữ liệu</span>
      </div>
      <div className="relative flex min-h-[180px] flex-1 flex-col items-center justify-center px-6 py-8 text-center">
        {/* empty axes only: no shape that could be read as data */}
        <div aria-hidden className="absolute inset-x-6 bottom-8 top-6 flex flex-col justify-between">
          {[0, 1, 2, 3].map((i) => (
            <span key={i} className="h-px w-full border-t border-dashed border-line-soft" />
          ))}
        </div>
        <span className="relative inline-flex h-9 w-9 items-center justify-center rounded-lg bg-white text-subtle ring-1 ring-line-soft">
          <Icon size={17} />
        </span>
        <p className="relative mt-2.5 max-w-[240px] text-[12.5px] leading-relaxed text-muted">{need}</p>
      </div>
    </section>
  );
}
