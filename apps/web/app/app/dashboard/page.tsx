import Link from "next/link";
import { Boxes, CheckCircle2, Circle, ClipboardList, ScanLine, Truck, Users } from "lucide-react";
import { PageHeader } from "@/components/app/PageHeader";
import { getAppContext } from "@/lib/server/active-store";
import { getDb } from "@/lib/server/db";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { CATEGORY_LABEL } from "@/lib/i18n/vi";

export const metadata = { title: "Tổng quan · StockAI" };

export default async function DashboardPage() {
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "store.read");
  const db = getDb();
  const [products, members] = await Promise.all([
    db.product.count({ where: { storeId: access.storeId, active: true } }),
    db.membership.count({ where: { storeId: access.storeId, active: true } }),
  ]);

  const steps = [
    { done: true, label: "Tạo cửa hàng", note: CATEGORY_LABEL[store.category as keyof typeof CATEGORY_LABEL] },
    { done: products >= 1, label: "Thêm sản phẩm bán chạy", note: `${products} / 20 sản phẩm gợi ý`, href: "/app/products" },
    { done: false, label: "Nhập số tồn đầu và kiểm kê nhanh", note: "Sắp có", soon: true },
    { done: false, label: "Thêm nhà cung cấp và báo giá", note: "Sắp có", soon: true },
  ];

  return (
    <>
      <PageHeader title={store.name} subtitle="Bắt đầu với vài bước đơn giản. Đề xuất nhập hàng sẽ xuất hiện khi có số tồn kho." />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat icon={<Boxes size={18} />} label="Sản phẩm đang bán" value={String(products)} />
        <Stat icon={<Users size={18} />} label="Thành viên" value={String(members)} />
        <Stat icon={<ScanLine size={18} />} label="Kiểm kê gần nhất" value="—" note="Chưa có dữ liệu" />
        <Stat icon={<ClipboardList size={18} />} label="Đơn nhập đang mở" value="—" note="Chưa có dữ liệu" />
      </div>

      <section className="app-card mt-6 p-5 sm:p-6">
        <h2 className="text-[17px] font-[620] tracking-[-0.02em]">Việc cần làm tiếp theo</h2>
        <ol className="mt-4 divide-y divide-line-soft">
          {steps.map((s) => (
            <li key={s.label} className="flex items-center gap-3 py-3.5">
              {s.done ? <CheckCircle2 size={20} className="shrink-0 text-primary" /> : <Circle size={20} className="shrink-0 text-line" />}
              <div className="min-w-0 flex-1">
                <p className={`text-[15px] font-[550] ${s.done ? "text-ink/60 line-through decoration-ink/20" : "text-ink"}`}>{s.label}</p>
                <p className="text-[13px] text-muted">{s.note}</p>
              </div>
              {s.href && !s.done && (
                <Link href={s.href} className="btn btn-primary btn-sm">
                  Bắt đầu
                </Link>
              )}
              {s.soon && <span className="badge badge-neutral">Sắp có</span>}
            </li>
          ))}
        </ol>
      </section>

      <section className="mt-6 grid gap-3 sm:grid-cols-3">
        {[
          { icon: <ScanLine size={18} />, label: "Kiểm kê" },
          { icon: <Truck size={18} />, label: "Nhận hàng" },
          { icon: <ClipboardList size={18} />, label: "Đề xuất nhập" },
        ].map((a) => (
          <div key={a.label} className="flex items-center gap-3 rounded-2xl border border-dashed border-line bg-white/60 p-4 text-muted">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-surface">{a.icon}</span>
            <span className="text-[14.5px] font-[550]">{a.label}</span>
            <span className="ml-auto text-[12px]">Sắp có</span>
          </div>
        ))}
      </section>
    </>
  );
}

function Stat({ icon, label, value, note }: { icon: React.ReactNode; label: string; value: string; note?: string }) {
  return (
    <div className="app-card p-4 sm:p-5">
      <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-surface text-ink/70 ring-1 ring-line-soft">{icon}</span>
      <p className="mt-4 text-[13px] text-muted">{label}</p>
      <p className="mt-0.5 text-[26px] font-[640] tracking-[-0.03em]">{value}</p>
      {note && <p className="text-[12px] text-subtle">{note}</p>}
    </div>
  );
}
