import Link from "next/link";
import { ArrowLeft, ClipboardList } from "lucide-react";
import { CatalogForm, QuoteConfirmButton, QuoteForm } from "@/components/app/procurement/SupplierCommercial";
import { SupplierEditForm } from "@/components/app/procurement/SupplierEditForm";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { formatVnd } from "@/lib/i18n/vi";
import { CHANNEL_LABEL, TRUST_LABEL } from "@/lib/i18n/procurement";
import { fmtDay } from "@/components/app/procurement/shared";
import { getAppContext } from "@/lib/server/active-store";
import { orNotFound } from "@/lib/server/procurement/not-found";
import { ymdFromNow } from "@/lib/server/procurement/defaults";
import { TRUST_FORMULA } from "@/lib/server/procurement/trust";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { getSupplier } from "@/lib/server/services/suppliers";
import { listProducts } from "@/lib/server/services/products";

export const metadata = { title: "Chi tiết nhà cung cấp · StockAI" };

export default async function SupplierDetailPage({ params }: { params: Promise<{ supplierId: string }> }) {
  const { supplierId } = await params;
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "supplier.read");
  const detail = await orNotFound(getSupplier(access, supplierId));
  const canManage = hasPermission(access, "supplier.manage");
  const canQuote = hasPermission(access, "quote.create");
  const canConfirm = hasPermission(access, "quote.confirm");
  const products = canManage || canQuote ? (await listProducts(access, { limit: 200, active: true })).items : [];
  const catalog = detail.catalog;
  const s = detail.supplier;
  const t = detail.trust;

  return (
    <>
      <Link href="/app/suppliers" className="mb-3 inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-ink">
        <ArrowLeft size={15} aria-hidden /> Nhà cung cấp
      </Link>
      <PageHeader
        title={s.name}
        subtitle={`Liên hệ: ${CHANNEL_LABEL[s.preferredChannel] ?? s.preferredChannel}${s.phone ? ` · ${s.phone}` : ""}${s.zalo ? ` · Zalo ${s.zalo}` : ""}`}
        meta={s.trusted ? <span className="badge badge-success">Tin dùng</span> : undefined}
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <section className="app-card p-5 lg:col-span-1">
          <h2 className="text-[13px] font-[620] text-muted">Độ tin cậy</h2>
          <p className="mt-2 text-[28px] font-[680] tabular-nums">{t.state === "SCORED" && t.score !== null ? `${t.score}/100` : "—"}</p>
          <p className="mt-1 text-[13px] text-muted">{TRUST_LABEL[t.state] ?? t.state}</p>
          <p className="mt-3 text-[12px] leading-relaxed text-subtle">
            {t.transactionCount} giao dịch đã xác minh. Cần ít nhất {t.minSample} đơn đã xác nhận để có điểm.
          </p>
          <p className="mt-3 text-[11.5px] leading-relaxed text-subtle">Công thức: {TRUST_FORMULA}</p>
        </section>

        <section className="app-card p-5 lg:col-span-2">
          <h2 className="mb-3 text-[15px] font-[620]">Giá nhập hiện tại</h2>
          {catalog.length === 0 ? (
            <p className="text-[13px] text-muted">Chưa có giá nhập. Nhập giá để tạo báo giá.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Sản phẩm</th>
                    <th className="text-right">Đơn giá</th>
                    <th className="text-right">Tối thiểu</th>
                    <th className="text-right">Số ngày giao</th>
                  </tr>
                </thead>
                <tbody>
                  {catalog.map((c) => (
                    <tr key={c.id}>
                      <td>
                        {c.productName} <span className="text-subtle">· {c.sku}</span>
                      </td>
                      <td className="text-right tabular-nums">
                        {formatVnd(c.unitPriceVnd)} / {c.baseUnit}
                      </td>
                      <td className="text-right">{c.moqUnits}</td>
                      <td className="text-right">{c.leadDays}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {canManage ? (
            <div className="mt-5 border-t border-line-soft pt-5">
              <h3 className="mb-3 text-[14px] font-[620]">Cập nhật giá nhập</h3>
              <CatalogForm storeId={store.id} supplierId={s.id} products={products.map((p) => ({ id: p.id, name: p.name, sku: p.sku, baseUnit: p.baseUnit }))} />
            </div>
          ) : null}
        </section>
      </div>

      {canManage ? (
        <section className="app-card mt-6 p-5">
          <h2 className="mb-3 text-[15px] font-[620]">Thông tin nhà cung cấp</h2>
          <SupplierEditForm storeId={store.id} supplier={s} />
        </section>
      ) : null}
      <section className="app-card mt-6 p-5">
        <h2 className="mb-3 text-[15px] font-[620]">Báo giá</h2>
        {detail.quotes.length === 0 ? (
          <EmptyState icon={ClipboardList} title="Chưa có báo giá" compact>
            Báo giá nháp cần được xác nhận trước khi dùng để đặt hàng.
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Trạng thái</th>
                  <th>Hạn</th>
                  <th className="text-right">Số dòng</th>
                  <th className="text-right">Phí giao</th>
                  <th className="text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {detail.quotes.map((q) => (
                  <tr key={q.id}>
                    <td>
                      <span className={`badge badge-${q.status === "CONFIRMED" ? "success" : q.status === "DRAFT" ? "neutral" : "warning"}`}>
                        {q.status === "CONFIRMED" ? "Đã xác nhận" : q.status === "DRAFT" ? "Nháp" : "Đã thay thế"}
                      </span>
                      {q.expired && q.status !== "SUPERSEDED" ? <span className="badge badge-danger ml-2">Hết hạn</span> : null}
                    </td>
                    <td>{fmtDay(q.expiresAt)}</td>
                    <td className="text-right">{q.lineCount}</td>
                    <td className="text-right tabular-nums">{formatVnd(q.shippingFeeVnd)}</td>
                    <td className="text-right">
                      {q.status === "DRAFT" && canConfirm ? <QuoteConfirmButton storeId={store.id} quoteId={q.id} version={q.version} /> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {canQuote && catalog.length > 0 ? (
          <div className="mt-5 border-t border-line-soft pt-5">
            <h3 className="mb-3 text-[14px] font-[620]">Tạo báo giá nháp từ giá nhập</h3>
            <QuoteForm
              storeId={store.id}
              supplierId={s.id}
              defaultExpiry={ymdFromNow(30)}
              catalog={catalog.map((c) => ({
                productId: c.productId,
                productName: c.productName,
                sku: c.sku,
                baseUnit: c.baseUnit,
                unitPriceVnd: c.unitPriceVnd,
                moqUnits: c.moqUnits,
                leadDays: c.leadDays,
              }))}
            />
          </div>
        ) : null}
      </section>
    </>
  );
}
