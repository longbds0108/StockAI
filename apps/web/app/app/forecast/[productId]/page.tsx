import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Boxes, LineChart, Target } from "lucide-react";
import { DemandChart, StockPathChart } from "@/components/app/forecast/Charts";
import { ProductSettingsForm } from "@/components/app/forecast/ProductSettingsForm";
import { RecalcButton } from "@/components/app/forecast/RecalcButton";
import { EmptyState } from "@/components/ui/EmptyState";
import { MetricCard } from "@/components/ui/MetricCard";
import { PageHeader } from "@/components/ui/PageHeader";
import { getAppContext } from "@/lib/server/active-store";
import { hasPermission, isUuid, requireStoreAccess } from "@/lib/server/permissions/access";
import { getProductForecast } from "@/lib/server/services/forecast";
import { ANOMALY_LABEL, CONFIDENCE_LABEL, CONFIDENCE_TONE, confidenceText, FLAG_LABEL, fmtDate, fmtNum, OUTCOME_LABEL, QUALITY_TONE, RISK_LABEL, RISK_TONE, TREND_LABEL } from "@/lib/i18n/forecast";
import { formatDateTime, formatVnd } from "@/lib/i18n/vi";

export const metadata = { title: "Chi tiết dự báo · StockAI" };

type Backtest = {
  methodLabel: string;
  folds: number;
  pairs: number;
  mae: number | null;
  rmse: number | null;
  wape: number | null;
  bias: number | null;
  naiveMae: number | null;
  skillVsNaive: number | null;
  intervalMethod: string | null;
};

export default async function ProductForecastPage({ params }: { params: Promise<{ productId: string }> }) {
  const { productId } = await params;
  if (!isUuid(productId)) notFound();
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "forecast.read");
  const data = await getProductForecast(access, productId).catch(() => null);
  if (!data) notFound();
  const { product: p, result: r, history, historyQuality: hq, stale, run } = data;
  const canRun = hasPermission(access, "forecast.run");
  const canEdit = hasPermission(access, "product.update");
  const runBtn = canRun ? <RecalcButton storeId={store.id} active={null} /> : undefined;
  const bt = (r?.backtest ?? null) as Backtest | null;
  const q = r?.quality ?? null;
  const rep = r?.replenishment ?? null;
  const fmtPct = (x: number | null) => (x === null ? "—" : `${(x * 100).toFixed(0)}%`);

  return (
    <>
      <Link href="/app/forecast" className="mb-3 inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-ink">
        <ArrowLeft size={14} aria-hidden /> Dự báo nhu cầu
      </Link>
      <PageHeader
        title={p.name}
        subtitle={`${p.sku} · đơn vị ${p.baseUnit}${p.lastCountedAt ? ` · kiểm kê ${fmtDate(p.lastCountedAt)}` : " · chưa kiểm kê"}`}
        meta={r ? <span className={`badge badge-${CONFIDENCE_TONE[r.confidence]}`}>{confidenceText(r.confidence)}</span> : undefined}
        action={runBtn}
      />

      {stale && run && <p role="status" className="mb-4 text-[13px] text-muted">Có số liệu mới sau lần tính gần nhất. Bấm “Tính lại dự báo” để cập nhật.</p>}

      {!r || r.outcome === "NEEDS_INPUT" ? (
        <div className="app-card mb-4">
          <EmptyState icon={LineChart} title="Chưa có dự báo cho sản phẩm này" action={runBtn}>
            Chưa đủ số liệu để dự báo. StockAI không tự đoán số bán. Nhập số bán hoặc kiểm kê tồn rồi tính lại, hoặc nhập ước lượng bán/ngày ở phần thiết lập bên dưới.
          </EmptyState>
        </div>
      ) : (
        <>
          <p className="mb-4 text-[13px] text-muted">{OUTCOME_LABEL[r.outcome]} · {r.methodLabel}</p>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <MetricCard icon={LineChart} label="Bán trung bình/ngày" value={r.dailyMean === null ? "—" : fmtNum(r.dailyMean, 2)} note={r.dailyMean === null ? "Chưa đủ số liệu" : `${p.baseUnit}/ngày, 30 ngày tới`} />
            <MetricCard icon={Boxes} label="Tồn hiện tại" value={r.onHand === null ? "—" : `${fmtNum(r.onHand, 0)} ${p.baseUnit}`} note={r.onHand === null ? "Chưa kiểm kê" : `Còn đủ ${r.daysOfSupply === null ? "—" : fmtNum(r.daysOfSupply, 1)} ngày`} />
            <MetricCard icon={Target} label="Hết hàng vào" value={fmtDate(r.stockoutDate)} note={r.stockoutDate ? "Nếu không có đơn về" : "Chưa xác định"} />
            <MetricCard icon={Target} label="Nên nhập" value={`${fmtNum(r.reorderQty, 0)} ${p.baseUnit}`} note={rep?.orderRecommended ? `Điểm đặt ${fmtNum(r.reorderPoint, 0)}` : "Chưa cần nhập"} muted={!rep?.orderRecommended} />
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-[1.4fr_1fr]">
            <section className="app-card p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="card-title">Số bán đã ghi và dự báo</h2>
                <span className={`badge badge-${RISK_TONE[r.risk]}`}>{RISK_LABEL[r.risk]}</span>
              </div>
              <p className="mt-1 text-[12px] text-muted">{TREND_LABEL} Ngày không có số liệu được để trống, không tính là bằng 0.</p>
              <div className="mt-4">
                {r.forecast.daily ? (
                  <DemandChart history={history} forecast={r.forecast.daily} low={r.forecast.dailyLow} high={r.forecast.dailyHigh} startDate={r.forecast.startDate} unit={p.baseUnit} />
                ) : (
                  <p className="text-[14px] text-muted">Chưa có đường dự báo. Sản phẩm chỉ có số bán ghi nhận hoặc không có số bán nào.</p>
                )}
              </div>
              {r.forecast.horizons && (
                <dl className="mt-4 grid grid-cols-3 gap-3 text-[13px]">
                  {(["7", "14", "30"] as const).map((h) => {
                    const x = r.forecast.horizons?.[h];
                    return (
                      <div key={h} className="rounded-lg border border-line px-3 py-2">
                        <dt className="text-muted">{h} ngày tới</dt>
                        <dd className="num text-[18px] font-[650]">{x ? fmtNum(x.total, 0) : "—"}</dd>
                        {x && x.low !== null && x.high !== null && <dd className="num text-[12px] text-muted">khoảng {fmtNum(x.low, 0)}–{fmtNum(x.high, 0)}</dd>}
                      </div>
                    );
                  })}
                </dl>
              )}
            </section>

            <section className="app-card p-4 sm:p-5">
              <h2 className="card-title">Tồn dự kiến</h2>
              <div className="mt-4">
                {r.onHand !== null && r.dailyMean !== null && r.dailyMean > 0 ? (
                  <StockPathChart onHand={r.onHand} dailyMean={r.dailyMean} reorderPoint={r.reorderPoint} unit={p.baseUnit} />
                ) : (
                  <p className="text-[14px] text-muted">{r.onHand === null ? "Chưa có số tồn để vẽ đường tồn dự kiến. Hãy kiểm kê." : "Không có bán dự kiến nên tồn không giảm."}</p>
                )}
              </div>
            </section>
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <section className="app-card p-4 sm:p-5">
              <h2 className="card-title">Vì sao có đề xuất này</h2>
              <ul className="mt-3 list-disc space-y-1.5 pl-5 text-[14px]">
                {r.explanation.reasons.map((t, i) => <li key={i}>{t}</li>)}
              </ul>
              <h3 className="mt-5 text-[13px] font-[650] text-muted">Dữ liệu đã dùng</h3>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-[13px] text-muted">
                {r.explanation.dataUsed.map((t, i) => <li key={i}>{t}</li>)}
              </ul>
              {rep && rep.flags.length > 0 && (
                <>
                  <h3 className="mt-5 text-[13px] font-[650] text-muted">Lưu ý</h3>
                  <ul className="mt-2 space-y-1 text-[13px] text-muted">
                    {rep.flags.map((c) => <li key={c}>• {FLAG_LABEL[c] ?? c}</li>)}
                  </ul>
                </>
              )}
              {rep && (
                <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-2 text-[13px]">
                  <dt className="text-muted">Tồn an toàn</dt><dd className="num text-right">{fmtNum(rep.safetyStock, 0)}</dd>
                  <dt className="text-muted">Nhu cầu trong thời gian giao hàng</dt><dd className="num text-right">{fmtNum(rep.leadTimeDemand, 1)}</dd>
                  <dt className="text-muted">Điểm đặt hàng</dt><dd className="num text-right">{fmtNum(r.reorderPoint, 0)}</dd>
                  <dt className="text-muted">Mức tồn mục tiêu</dt><dd className="num text-right">{fmtNum(rep.orderUpTo, 0)}</dd>
                  <dt className="text-muted">Chi phí dự kiến</dt><dd className="num text-right">{r.expectedCostVnd ? formatVnd(r.expectedCostVnd) : "Chưa có đơn giá"}</dd>
                </dl>
              )}
            </section>

            <section className="app-card p-4 sm:p-5">
              <h2 className="card-title">Độ chính xác từ kiểm thử lùi</h2>
              <p className="mt-1 text-[12px] text-muted">
                Mô phỏng dự báo 7 ngày trên quá khứ, chỉ dùng số liệu có trước mỗi ngày dự báo. Đây là kết quả trên lịch sử của chính sản phẩm này, không phải lời hứa về tương lai.
              </p>
              {bt && bt.folds > 0 ? (
                <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-[13px]">
                  <dt className="text-muted">Phương pháp</dt><dd className="text-right">{bt.methodLabel}</dd>
                  <dt className="text-muted">Số lần kiểm thử</dt><dd className="num text-right">{bt.folds} (cặp ngày: {bt.pairs})</dd>
                  <dt className="text-muted">Sai số tuyệt đối TB (MAE)</dt><dd className="num text-right">{fmtNum(bt.mae, 2)}</dd>
                  <dt className="text-muted">Sai số gốc (RMSE)</dt><dd className="num text-right">{fmtNum(bt.rmse, 2)}</dd>
                  <dt className="text-muted">Sai số theo tổng (WAPE)</dt><dd className="num text-right">{bt.wape === null ? "Không đo được (tổng thực tế = 0)" : fmtPct(bt.wape)}</dd>
                  <dt className="text-muted">Lệch (bias, + là dự báo cao)</dt><dd className="num text-right">{bt.bias === null ? "—" : `${bt.bias >= 0 ? "+" : ""}${fmtPct(bt.bias)}`}</dd>
                  <dt className="text-muted">MAE của cách đơn giản nhất (Naive)</dt><dd className="num text-right">{fmtNum(bt.naiveMae, 2)}</dd>
                  <dt className="text-muted">So với Naive</dt><dd className="num text-right">{bt.skillVsNaive === null ? "—" : `${bt.skillVsNaive >= 0 ? "tốt hơn " : "kém hơn "}${fmtPct(Math.abs(bt.skillVsNaive))}`}</dd>
                </dl>
              ) : (
                <p className="mt-4 text-[14px] text-muted">Chưa đủ số ngày để kiểm thử lùi, nên không có số đo độ chính xác.</p>
              )}
              {bt?.intervalMethod && <p className="mt-3 text-[12px] text-muted">Khoảng ước lượng: {bt.intervalMethod}.</p>}
            </section>
          </div>

          {q && (
            <section className="app-card mt-4 p-4 sm:p-5">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="card-title">Chất lượng số liệu</h2>
                <span className={`badge badge-${QUALITY_TONE[q.label] ?? "neutral"}`}>{q.label} · {q.score} điểm</span>
              </div>
              <dl className="mt-4 grid grid-cols-2 gap-3 text-[13px] sm:grid-cols-4">
                <div><dt className="text-muted">Ngày có số bán</dt><dd className="num text-[16px] font-[650]">{hq.recordedDays}</dd></div>
                <div><dt className="text-muted">Ngày chưa có số liệu</dt><dd className="num text-[16px] font-[650]">{hq.missingDays}</dd></div>
                <div><dt className="text-muted">Ngày hết hàng</dt><dd className="num text-[16px] font-[650]">{hq.stockoutDays}</dd></div>
                <div><dt className="text-muted">Độ phủ dữ liệu</dt><dd className="num text-[16px] font-[650]">{fmtPct(hq.coverage)}</dd></div>
              </dl>
              {q.anomalies.length > 0 ? (
                <ul className="mt-4 space-y-2 text-[13px]">
                  {q.anomalies.map((a, i) => (
                    <li key={i} className="rounded-lg border border-line px-3 py-2">
                      <span className="font-[600]">{ANOMALY_LABEL[a.code] ?? a.code}.</span> <span className="text-muted">{a.text}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-4 text-[13px] text-muted">Không phát hiện bất thường đáng chú ý.</p>
              )}
              <p className="mt-3 text-[12px] text-subtle">Độ tin cậy dự báo: {CONFIDENCE_LABEL[r.confidence] ?? r.confidence}.</p>
            </section>
          )}
        </>
      )}

      <section className="app-card mt-4 p-4 sm:p-5">
        <h2 className="card-title">Thiết lập cho đề xuất</h2>
        <p className="mt-1 text-[13px] text-muted">
          Những số này StockAI không tự biết từ bán hàng. Thay đổi chỉ áp dụng khi bấm “Tính lại dự báo”.
          {!canEdit && " Bạn không có quyền sửa sản phẩm."}
        </p>
        <div className="mt-4">
          {canEdit ? (
            <ProductSettingsForm
              storeId={store.id}
              settings={{ id: p.id, version: p.version, leadDays: p.leadDays, safetyStock: p.safetyStock, moq: p.moq, reviewDays: p.reviewDays }}
            />
          ) : (
            <dl className="grid grid-cols-2 gap-3 text-[13px] sm:grid-cols-4">
              <div><dt className="text-muted">Thời gian giao hàng</dt><dd className="num">{p.leadDays} ngày</dd></div>
              <div><dt className="text-muted">Tồn an toàn</dt><dd className="num">{p.safetyStock}</dd></div>
              <div><dt className="text-muted">Nhập tối thiểu</dt><dd className="num">{p.moq ?? "—"}</dd></div>
              <div><dt className="text-muted">Chu kỳ nhập</dt><dd className="num">{p.reviewDays} ngày</dd></div>
            </dl>
          )}
        </div>
      </section>

      <p className="mt-4 text-[12px] text-subtle">
        {r ? `Tính lúc ${formatDateTime(r.explanation.computedAt)}.` : ""} Dự báo không dùng hóa đơn làm số bán.
      </p>
    </>
  );
}
