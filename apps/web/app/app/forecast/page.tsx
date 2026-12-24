import Link from "next/link";
import { AlertTriangle, Boxes, ClipboardCheck, LineChart, PackageX, ShieldAlert } from "lucide-react";
import { DaysBars } from "@/components/app/forecast/Charts";
import { RecalcButton } from "@/components/app/forecast/RecalcButton";
import { ForecastTabs } from "@/components/app/forecast/ForecastTabs";
import { EmptyState } from "@/components/ui/EmptyState";
import { MetricCard } from "@/components/ui/MetricCard";
import { PageHeader } from "@/components/ui/PageHeader";
import { getAppContext } from "@/lib/server/active-store";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { getForecastOverview, listForecastItems } from "@/lib/server/services/forecast";
import { CONFIDENCE_LABEL, fmtDate, fmtNum, OUTCOME_LABEL, RISK_LABEL, SCHEDULE_NOTE } from "@/lib/i18n/forecast";
import { formatDateTime } from "@/lib/i18n/vi";

export const metadata = { title: "Dự báo nhu cầu · StockAI" };

export default async function ForecastPage() {
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "forecast.read");
  const f = await getForecastOverview(access);
  const canRun = hasPermission(access, "forecast.run");
  // store-wide numbers come from the database over every product of the run; the priority list is one page
  const agg = f.aggregates;
  const needsAction = agg?.needsAction ?? 0;
  const noData = agg?.noData ?? 0;
  const dead = agg?.dead ?? 0;
  const withForecast = agg?.withForecast ?? 0;
  const horizon = (h: "7" | "14" | "30") => {
    const v = agg?.horizons[h];
    return !v || v.products === 0 ? null : v.total;
  };
  const priority = f.run
    ? (await listForecastItems(access, { sort: "risk", dir: "asc", withDays: true, pageSize: 10 })).items
    : [];

  return (
    <>
      <PageHeader
        title="Dự báo nhu cầu"
        subtitle={
          f.run
            ? `Tính lúc ${formatDateTime(f.run.completedAt ?? f.run.asOf)} · dựa trên số liệu đến ${fmtDate(f.run.asOf)}`
            : "Chưa có kết quả. Cần ít nhất một sản phẩm có số bán hoặc số tồn đã kiểm kê."
        }
        action={canRun ? <RecalcButton storeId={store.id} active={f.activeRun ? { id: f.activeRun.id, status: f.activeRun.status } : null} /> : undefined}
      />

      <ForecastTabs active="overview" />

      {f.store.isSynthetic && (
        <div className="mb-4 flex items-start gap-2 rounded-lg border border-line px-4 py-3 text-[13px]">
          <span className="badge badge-neutral">DEMO</span>
          <span className="text-muted">Cửa hàng này dùng dữ liệu mẫu. Số trên trang chỉ để xem thử, không phải số bán thật.</span>
        </div>
      )}

      {f.stale && !f.activeRun && (
        <div role="status" className="mb-4 flex items-start gap-2 rounded-lg border border-line px-4 py-3 text-[13px] text-muted">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />
          <span>Có số liệu mới (bán hàng, kiểm kê hoặc nhập kho) sau lần tính gần nhất. Kết quả dưới đây có thể chưa cập nhật.</span>
        </div>
      )}

      {!f.run ? (
        <div className="app-card">
          <EmptyState
            icon={LineChart}
            title="Chưa có kết quả dự báo"
            action={canRun ? <RecalcButton storeId={store.id} active={f.activeRun ? { id: f.activeRun.id, status: f.activeRun.status } : null} /> : undefined}
          >
            Thêm số bán hàng hoặc kiểm kê tồn kho, rồi tính dự báo. Chưa có số liệu thì StockAI không đoán số bán.
          </EmptyState>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <MetricCard icon={Boxes} label="Sản phẩm đã tính" value={fmtNum(agg?.products ?? 0, 0)} note={`${withForecast} có dự báo`} />
            <MetricCard icon={ClipboardCheck} label="Cần xem đề xuất" value={fmtNum(needsAction, 0)} note="Hết, sắp hết hoặc nguy cơ cao" />
            <MetricCard icon={PackageX} label="Thiếu dữ liệu" value={fmtNum(noData, 0)} note="Chưa đủ số bán hoặc tồn" muted={noData === 0} />
            <MetricCard icon={ShieldAlert} label="Tồn chết" value={fmtNum(dead, 0)} note="Không bán trong 30 ngày" muted={dead === 0} />
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_1.2fr]">
            <section className="app-card p-4 sm:p-5">
              <h2 className="card-title">Nhu cầu dự kiến (toàn cửa hàng)</h2>
              <p className="mt-1 text-[13px] text-muted">Tổng số bán dự kiến của các sản phẩm có dự báo. Chưa tính đơn đang về, vì M2 chưa có dữ liệu đơn nhập.</p>
              <dl className="mt-4 divide-y divide-line">
                {(["7", "14", "30"] as const).map((h) => {
                  const v = horizon(h);
                  return (
                    <div key={h} className="flex items-baseline justify-between py-3">
                      <dt className="text-[14px]">{h} ngày tới</dt>
                      <dd className="num text-[20px] font-[650]">{v === null ? "—" : fmtNum(v, 0)}</dd>
                    </div>
                  );
                })}
              </dl>
              <p className="mt-3 text-[12px] text-muted">{SCHEDULE_NOTE}</p>
            </section>

            <section className="app-card p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="card-title">Ưu tiên theo số ngày còn đủ hàng</h2>
                <Link href="/app/forecast/risk" className="btn btn-quiet btn-sm">Xem rủi ro</Link>
              </div>
              {priority.length === 0 ? (
                <p className="mt-4 text-[14px] text-muted">Chưa có sản phẩm nào đủ dữ liệu để tính số ngày còn hàng.</p>
              ) : (
                <div className="mt-4">
                  <DaysBars rows={priority.map((i) => ({ name: i.name, days: i.daysOfSupply ?? 0, risk: i.risk }))} />
                </div>
              )}
            </section>
          </div>

          <section className="app-card mt-4 p-4 sm:p-5">
            <h2 className="card-title">Cách đọc kết quả</h2>
            <ul className="mt-3 list-disc space-y-1.5 pl-5 text-[14px] text-muted">
              <li>Mỗi sản phẩm có nguồn dự báo: {Object.values(OUTCOME_LABEL).join(" · ")}.</li>
              <li>Độ tin cậy: {Object.values(CONFIDENCE_LABEL).join(" · ")}. Độ thấp nghĩa là nên kiểm tra thêm trước khi đặt hàng.</li>
              <li>Mức rủi ro: {Object.values(RISK_LABEL).join(" · ")}.</li>
              <li>Số liệu lấy từ bán hàng đã ghi, kiểm kê và sổ kho. Hóa đơn chỉ dùng để lấy đơn giá, không dùng làm số bán.</li>
            </ul>
          </section>
          <p className="mt-4 text-[12px] text-subtle">Phiên bản thuật toán {f.run.algorithmVersion} · {f.run.itemCount} sản phẩm · {f.run.durationMs ?? "—"} ms.</p>
        </>
      )}
    </>
  );
}
