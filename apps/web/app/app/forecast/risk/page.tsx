import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import { DaysBars } from "@/components/app/forecast/Charts";
import { ForecastTabs } from "@/components/app/forecast/ForecastTabs";
import { RecalcButton } from "@/components/app/forecast/RecalcButton";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { getAppContext } from "@/lib/server/active-store";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { getForecastOverview, listForecastItems, RISK_CODES } from "@/lib/server/services/forecast";
import { Pager } from "@/components/app/forecast/Pager";
import { FLAG_LABEL, fmtDate, fmtNum, RISK_LABEL, RISK_PRIORITY, RISK_TONE } from "@/lib/i18n/forecast";

export const metadata = { title: "Rủi ro tồn kho · StockAI" };

const ORDER = ["STOCKOUT", "HIGH", "MEDIUM", "DEAD_STOCK", "OVERSTOCK", "NO_DATA", "OK"] as const;
const GROUP_NOTE: Record<string, string> = {
  STOCKOUT: "Đã hết hàng. Nhập ngay nếu vẫn bán.",
  HIGH: "Số ngày còn hàng ngắn hơn thời gian giao hàng.",
  MEDIUM: "Đã xuống dưới điểm đặt hàng.",
  DEAD_STOCK: "Có tồn nhưng không bán trong 30 ngày gần đây. Cân nhắc khuyến mãi hoặc giảm nhập.",
  OVERSTOCK: "Tồn đủ hơn 60 ngày bán. Tạm dừng nhập.",
  NO_DATA: "Chưa đủ số bán hoặc số tồn nên chưa đánh giá được rủi ro.",
  OK: "Tồn đủ, chưa cần nhập.",
};

const SECTION_PAGE = 20;

export default async function RiskPage({ searchParams }: { searchParams: Promise<{ risk?: string; page?: string }> }) {
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "forecast.read");
  const sp = await searchParams;
  const canRun = hasPermission(access, "forecast.run");
  const f = await getForecastOverview(access);
  const runBtn = canRun ? <RecalcButton storeId={store.id} active={f.activeRun ? { id: f.activeRun.id, status: f.activeRun.status } : null} /> : undefined;
  // the chart: the 15 products closest to running out, dead stock excluded (server-side sort over all products)
  const chart = f.run
    ? (await listForecastItems(access, { withDays: true, excludeRisk: ["DEAD_STOCK"], sort: "daysOfSupply", dir: "asc", pageSize: 15 })).items
    : [];
  // each section shows 20 products; a section can be paged with ?risk=<code>&page=<n>
  const focus = (RISK_CODES as readonly string[]).includes(sp.risk ?? "") ? (sp.risk as string) : null;
  const sections = await Promise.all(
    ORDER.map(async (r) => {
      const count = f.aggregates?.byRisk[r] ?? 0;
      if (count === 0) return { r, count, list: null };
      const list = await listForecastItems(access, {
        risk: [r],
        sort: "daysOfSupply",
        dir: "asc",
        pageSize: SECTION_PAGE,
        page: focus === r ? Math.max(1, Number(sp.page) || 1) : 1,
      });
      return { r, count, list };
    }),
  );

  return (
    <>
      <PageHeader
        title="Rủi ro tồn kho"
        subtitle={f.run ? `Số liệu đến ${fmtDate(f.run.asOf)} · ${f.aggregates?.products ?? 0} sản phẩm` : "Chưa có kết quả dự báo."}
        action={runBtn}
      />
      <ForecastTabs active="risk" />

      {!f.run ? (
        <div className="app-card">
          <EmptyState icon={ShieldAlert} title="Chưa có đánh giá rủi ro" action={runBtn}>
            Cần tính dự báo để xem sản phẩm nào có nguy cơ hết hàng hoặc tồn quá nhiều.
          </EmptyState>
        </div>
      ) : (
        <>
          {chart.length > 0 && (
            <section className="app-card mb-4 p-4 sm:p-5">
              <h2 className="card-title">Số ngày còn đủ hàng (15 sản phẩm gần hết nhất)</h2>
              <p className="mt-1 text-[12px] text-muted">Thanh đỏ: nguy cơ cao hoặc hết hàng. Thanh dài nhất hiển thị tối đa 60 ngày.</p>
              <div className="mt-4">
                <DaysBars rows={chart.map((i) => ({ name: i.name, days: i.daysOfSupply ?? 0, risk: i.risk }))} />
              </div>
            </section>
          )}

          <div className="grid gap-4">
            {sections.map(({ r, count, list }) => {
              if (!list || count === 0) return null;
              return (
                <section key={r} className="app-card p-4 sm:p-5" aria-labelledby={`risk-${r}`}>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 id={`risk-${r}`} className="card-title">{RISK_LABEL[r]}</h2>
                    <span className={`badge badge-${RISK_TONE[r]}`}>{count} sản phẩm</span>
                  </div>
                  <p className="mt-1 text-[13px] text-muted">{GROUP_NOTE[r]}</p>
                  <ul className="mt-3 divide-y divide-line">
                    {list.items.map((i) => (
                      <li key={i.productId} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                        <div className="min-w-0">
                          <Link href={`/app/forecast/${i.productId}`} className="font-[600] hover:underline">{i.name}</Link>
                          <div className="text-[12px] text-muted">{i.sku}</div>
                          {i.replenishment.flags.length > 0 && (
                            <div className="mt-1 text-[12px] text-subtle">{i.replenishment.flags.map((c) => FLAG_LABEL[c] ?? c).join(" ")}</div>
                          )}
                        </div>
                        <dl className="grid grid-cols-3 gap-x-4 text-[13px] sm:text-right">
                          <div><dt className="text-muted">Tồn</dt><dd className="num">{i.onHand === null ? "—" : `${fmtNum(i.onHand, 0)} ${i.baseUnit}`}</dd></div>
                          <div><dt className="text-muted">Còn đủ</dt><dd className="num">{i.daysOfSupply === null ? "—" : `${fmtNum(i.daysOfSupply, 1)} ngày`}</dd></div>
                          <div><dt className="text-muted">Hết hàng vào</dt><dd className="num">{fmtDate(i.stockoutDate)}</dd></div>
                        </dl>
                      </li>
                    ))}
                  </ul>
                  <Pager basePath="/app/forecast/risk" params={{ risk: r }} page={list.page.page} totalPages={list.page.totalPages} total={count} />
                </section>
              );
            })}
          </div>
          {sections.every((x) => x.count === 0) && (
            <p className="mt-4 text-[14px] text-muted">Không có sản phẩm nào trong danh sách rủi ro.</p>
          )}
          <p className="mt-4 text-[12px] text-subtle">Sắp xếp theo mức ưu tiên: {Object.keys(RISK_PRIORITY).map((k) => RISK_LABEL[k]).join(" → ")}.</p>
        </>
      )}
    </>
  );
}
