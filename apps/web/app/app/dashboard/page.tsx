import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Boxes,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  FileSpreadsheet,
  LineChart,
  PackageMinus,
  PackagePlus,
  PackageX,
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
import { getStoreForecast } from "@/lib/server/services/forecast";
import { getOwnerWallet } from "@/lib/server/services/owner-wallet";
import { CATEGORY_LABEL } from "@/lib/i18n/vi";
import { fmtDate } from "@/lib/i18n/forecast";

export const metadata = { title: "Tổng quan · StockAI" };

const TODAY = () =>
  new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date());

export default async function DashboardPage() {
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "store.read");
  const db = getDb();
  const [active, inactive, members, withEstimate, salesDays, documents] = await Promise.all([
    db.product.count({ where: { storeId: access.storeId, active: true } }),
    db.product.count({ where: { storeId: access.storeId, active: false } }),
    db.membership.count({ where: { storeId: access.storeId, active: true } }),
    db.product.count({ where: { storeId: access.storeId, active: true, estimatedDailySales: { not: null } } }),
    db.dailySale.count({ where: { storeId: access.storeId } }),
    db.document.count({ where: { storeId: access.storeId, status: "CONFIRMED" } }),
  ]);
  const forecast = hasPermission(access, "forecast.read") ? await getStoreForecast(access) : null;
  const fc = forecast && forecast.run ? {
    asOf: forecast.run.asOf,
    reorder: forecast.items.filter((i) => i.replenishment.orderRecommended).length,
    overstock: forecast.items.filter((i) => i.risk === "OVERSTOCK").length,
    dead: forecast.items.filter((i) => i.risk === "DEAD_STOCK").length,
  } : null;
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
    {
      done: salesDays > 0,
      label: "Ghi số bán hằng ngày",
      note: salesDays > 0 ? "Đã có lịch sử bán" : "Không cần POS: ghi tay cuối ngày hoặc nhập CSV",
      href: active ? "/app/sales" : undefined,
    },
    {
      done: documents > 0,
      label: "Chụp hóa đơn khi nhận hàng",
      note: documents > 0 ? `${documents} chứng từ đã nhập kho` : "StockAI đọc thành bản nháp, bạn xác nhận",
      href: active ? "/app/documents" : undefined,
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

      {active === 0 && canCreate && (
        <section aria-label="Bắt đầu" className="app-card mb-5 p-5">
          <h2 className="card-title">Bắt đầu với cửa hàng chưa có dữ liệu</h2>
          <p className="mt-1 text-[13px] text-muted">Chọn một cách để có danh mục sản phẩm. Khoảng 20 sản phẩm bán chạy là đủ để StockAI bắt đầu gợi ý.</p>
          <div className="mt-4 grid gap-3 md:grid-cols-3">
            <StartOption icon={PackagePlus} title="Thêm từng sản phẩm" text="Nhập tên, đơn vị và quét mã vạch. Phù hợp khi bắt đầu với ít sản phẩm." href="/app/products?new=1" />
            <StartOption icon={FileSpreadsheet} title="Nhập danh mục từ CSV" text="Có sẵn danh sách trong Excel? Tải file mẫu, điền và nhập một lần, kèm tồn đầu." href="/app/inventory/import" />
            <StartOption icon={ScanLine} title="Chụp hóa đơn nhập hàng" text="Sau khi có sản phẩm, chụp hóa đơn để cộng hàng vào kho sau khi bạn xác nhận." href="/app/documents" />
          </div>
        </section>
      )}

      {/* Quick actions: big, thumb-friendly tiles on mobile */}
      <section aria-label="Thao tác nhanh" className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <QuickAction icon={PackagePlus} label="Thêm sản phẩm" href={canCreate ? "/app/products?new=1" : undefined} />
        <QuickAction icon={ScanLine} label="Quét hóa đơn" href={hasPermission(access, "document.upload") ? "/app/documents" : undefined} />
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
                { icon: PackagePlus, label: "Sản phẩm cần nhập thêm", value: fc ? String(fc.reorder) : null },
                { icon: AlertTriangle, label: "Sản phẩm tồn kho quá cao", value: fc ? String(fc.overstock) : null },
                { icon: PackageX, label: "Tồn chết (không bán 30 ngày)", value: fc ? String(fc.dead) : null },
                { icon: ClipboardList, label: "Đơn hàng cần phê duyệt", value: null, soon: "M3" },
              ].map(({ icon: Icon, label, value, soon }) => (
                <li key={label} className="flex items-center gap-3 px-5 py-3">
                  <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-canvas text-subtle ring-1 ring-line-soft">
                    <Icon size={15} />
                  </span>
                  <span className="flex-1 text-[13px] text-muted">{label}</span>
                  {soon ? (
                    <span className="text-[12px] text-subtle">Có ở giai đoạn {soon}</span>
                  ) : value !== null ? (
                    <Link href={label.startsWith("Tồn chết") || label.includes("tồn kho quá") ? "/app/forecast/risk" : "/app/forecast/recommendations"} className="num text-[14px] font-[650] hover:underline">{value}</Link>
                  ) : (
                    <span className="text-[12px] text-subtle">Chưa có dữ liệu</span>
                  )}
                </li>
              ))}
            </ul>
            <p className="border-t border-line-soft px-5 py-3 text-[12px] leading-relaxed text-subtle">
              {fc ? `Số liệu từ lần tính dự báo ngày ${fmtDate(fc.asOf)}.` : ""} Đề xuất chỉ xuất hiện khi có số tồn kho thật. StockAI không tự tạo đề xuất khi thiếu dữ liệu.
            </p>
          </section>
        </aside>
      </div>
    </>
  );
}

function StartOption({ icon: Icon, title, text, href }: { icon: LucideIcon; title: string; text: string; href: string }) {
  return (
    <Link href={href} className="flex gap-3 rounded-xl p-4 ring-1 ring-line-soft transition-colors hover:bg-canvas hover:ring-line">
      <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-light text-primary">
        <Icon size={18} strokeWidth={1.8} />
      </span>
      <span className="min-w-0">
        <span className="block text-[13.5px] font-[600] text-ink">{title}</span>
        <span className="mt-0.5 block text-[12.5px] text-muted">{text}</span>
      </span>
    </Link>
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
