import Link from "next/link";
import { ClipboardCheck } from "lucide-react";
import { ForecastTabs } from "@/components/app/forecast/ForecastTabs";
import { RecalcButton } from "@/components/app/forecast/RecalcButton";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { getAppContext } from "@/lib/server/active-store";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { getForecastOverview, listForecastItems } from "@/lib/server/services/forecast";
import { Pager } from "@/components/app/forecast/Pager";
import { CONFIDENCE_LABEL, CONFIDENCE_TONE, fmtDate, fmtNum, FLAG_LABEL, RISK_LABEL, RISK_TONE } from "@/lib/i18n/forecast";
import { formatVnd } from "@/lib/i18n/vi";

export const metadata = { title: "Đề xuất nhập hàng · StockAI" };

export default async function RecommendationsPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "forecast.read");
  const sp = await searchParams;
  const f = await getForecastOverview(access);
  const canRun = hasPermission(access, "forecast.run");
  // one page of recommendations, most urgent first; the count is over all products of the run
  const list = f.run
    ? await listForecastItems(access, { orderRecommended: true, sort: "risk", dir: "asc", page: Math.max(1, Number(sp.page) || 1), pageSize: 25 })
    : { items: [], page: { page: 1, pageSize: 25, total: 0, totalPages: 1 } };
  const rows = list.items;
  const total = list.page.total;
  const runBtn = canRun ? <RecalcButton storeId={store.id} active={f.activeRun ? { id: f.activeRun.id, status: f.activeRun.status } : null} /> : undefined;

  return (
    <>
      <PageHeader
        title="Đề xuất nhập hàng"
        subtitle={f.run ? `Tính lúc ${fmtDate(f.run.asOf)} · đề xuất, không tự đặt hàng` : "Chưa có kết quả dự báo."}
        action={runBtn}
      />
      <ForecastTabs active="recommendations" />

      {f.stale && !f.activeRun && f.run && <p role="status" className="mb-4 text-[13px] text-muted">Có số liệu mới sau lần tính gần nhất. Bấm “Tính lại dự báo” để cập nhật đề xuất.</p>}

      {!f.run ? (
        <div className="app-card">
          <EmptyState icon={ClipboardCheck} title="Chưa có đề xuất" action={runBtn}>
            Đề xuất chỉ có sau khi tính dự báo với số tồn đã biết.
          </EmptyState>
        </div>
      ) : total === 0 ? (
        <div className="app-card">
          <EmptyState icon={ClipboardCheck} title="Hiện chưa cần nhập thêm" compact>
            Không sản phẩm nào xuống dưới điểm đặt hàng. Các sản phẩm thiếu dữ liệu được liệt kê ở trang Rủi ro tồn kho.
          </EmptyState>
        </div>
      ) : (
        <>
          <p className="mb-3 text-[13px] text-muted">{total} sản phẩm cần xem. Số lượng là đề xuất để bạn duyệt. Đề xuất chưa trừ đơn đang về vì M3 chưa có dữ liệu đơn nhập.</p>

          <div className="hidden overflow-x-auto lg:block">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Sản phẩm</th>
                  <th className="text-right">Tồn</th>
                  <th className="text-right">Bán/ngày</th>
                  <th className="text-right">Điểm đặt</th>
                  <th className="text-right">Nên nhập</th>
                  <th className="text-right">Chi phí dự kiến</th>
                  <th>Rủi ro</th>
                  <th>Độ tin cậy</th>
                  <th>Lý do</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((i) => (
                  <tr key={i.productId}>
                    <td>
                      <Link href={`/app/forecast/${i.productId}`} className="font-[600] hover:underline">{i.name}</Link>
                      <div className="text-[12px] text-muted">{i.sku}</div>
                    </td>
                    <td className="num text-right">{i.onHand === null ? "—" : fmtNum(i.onHand, 0)}</td>
                    <td className="num text-right">{fmtNum(i.dailyMean, 2)}</td>
                    <td className="num text-right">{fmtNum(i.reorderPoint, 0)}</td>
                    <td className="num text-right font-[650]">{fmtNum(i.reorderQty, 0)} {i.baseUnit}</td>
                    <td className="num text-right">{i.expectedCostVnd ? formatVnd(i.expectedCostVnd) : "—"}</td>
                    <td><span className={`badge badge-${RISK_TONE[i.risk]}`}>{RISK_LABEL[i.risk]}</span></td>
                    <td><span className={`badge badge-${CONFIDENCE_TONE[i.confidence]}`}>{CONFIDENCE_LABEL[i.confidence]}</span></td>
                    <td className="max-w-[320px] text-[12px] text-muted">{i.explanation.reasons[0]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="grid gap-3 lg:hidden">
            {rows.map((i) => (
              <li key={i.productId} className="app-card p-4">
                <div className="flex items-start justify-between gap-2">
                  <Link href={`/app/forecast/${i.productId}`} className="font-[600] hover:underline">{i.name}</Link>
                  <span className={`badge badge-${CONFIDENCE_TONE[i.confidence]}`}>{CONFIDENCE_LABEL[i.confidence]}</span>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-[13px]">
                  <dt className="text-muted">Nên nhập</dt><dd className="num text-right font-[650]">{fmtNum(i.reorderQty, 0)} {i.baseUnit}</dd>
                  <dt className="text-muted">Tồn / điểm đặt</dt><dd className="num text-right">{i.onHand === null ? "—" : fmtNum(i.onHand, 0)} / {fmtNum(i.reorderPoint, 0)}</dd>
                  <dt className="text-muted">Chi phí dự kiến</dt><dd className="num text-right">{i.expectedCostVnd ? formatVnd(i.expectedCostVnd) : "—"}</dd>
                  <dt className="text-muted">Rủi ro</dt><dd className="text-right">{RISK_LABEL[i.risk]}</dd>
                </dl>
                {i.explanation.reasons[0] && <p className="mt-3 text-[12px] text-muted">{i.explanation.reasons[0]}</p>}
                {i.replenishment.flags.length > 0 && (
                  <p className="mt-2 text-[12px] text-subtle">{i.replenishment.flags.map((c) => FLAG_LABEL[c] ?? c).join(" ")}</p>
                )}
              </li>
            ))}
          </ul>
          <Pager basePath="/app/forecast/recommendations" params={{}} page={list.page.page} totalPages={list.page.totalPages} total={total} />
        </>
      )}
    </>
  );
}
