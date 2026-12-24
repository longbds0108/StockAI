import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ClipboardCheck, History, PencilLine } from "lucide-react";
import { ProductAvatar } from "@/components/app/ProductAvatar";
import { CorrectMovementButton } from "@/components/app/inventory/CorrectMovementButton";
import { StockActionDrawer } from "@/components/app/inventory/StockActionDrawer";
import { EmptyState } from "@/components/ui/EmptyState";
import { Pagination } from "@/components/ui/Pagination";
import { getAppContext } from "@/lib/server/active-store";
import { getDb } from "@/lib/server/db";
import { hasPermission, isUuid, requireStoreAccess } from "@/lib/server/permissions/access";
import { getInventoryItem, listMovements } from "@/lib/server/services/inventory";
import { formatDateTime, formatQty, MOVEMENT_LABEL, STOCK_STATUS_LABEL } from "@/lib/i18n/vi";

export const metadata = { title: "Lịch sử tồn kho · StockAI" };

const SOURCE_LABEL: Record<string, string> = { MANUAL: "Nhập tay", COUNT: "Kiểm kê", IMPORT: "Nhập file", DOCUMENT: "Chứng từ" };

export default async function InventoryItemPage({ params, searchParams }: { params: Promise<{ productId: string }>; searchParams: Promise<{ cursor?: string }> }) {
  const { productId } = await params;
  const { cursor } = await searchParams;
  if (!isUuid(productId)) notFound();
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "inventory.read");
  const item = await getInventoryItem(access, productId).catch(() => null);
  if (!item) notFound();
  const { items: movements, nextCursor } = await listMovements(access, productId, { limit: 30, cursor: cursor && isUuid(cursor) ? cursor : undefined });
  const corrected = new Set(
    (await getDb().inventoryMovement.findMany({ where: { storeId: access.storeId, productId, correctsId: { in: movements.map((m) => m.id) } }, select: { correctsId: true } })).map((m) => m.correctsId),
  );
  const actorIds = [...new Set(movements.map((m) => m.actorId).filter((v): v is string => Boolean(v)))];
  const actors = new Map((await getDb().user.findMany({ where: { id: { in: actorIds } }, select: { id: true, email: true } })).map((u) => [u.id, u.email ?? "—"]));
  const canMove = hasPermission(access, "inventory.move");
  const canCount = hasPermission(access, "inventory.count");
  const canCorrect = hasPermission(access, "inventory.correct");
  const stockItem = { productId: item.productId, name: item.name, sku: item.sku, baseUnit: item.baseUnit, onHand: item.onHand, version: item.version };
  const tone = { UNKNOWN: "badge-neutral", OUT: "badge-danger", LOW: "badge-warning", OK: "badge-success" }[item.status];

  return (
    <>
      <Link href="/app/inventory" className="mb-4 inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-ink">
        <ArrowLeft size={15} /> Kho hàng
      </Link>

      <section className="app-card mb-5 p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <ProductAvatar name={item.name} size={48} />
            <div className="min-w-0">
              <h1 className="truncate text-[20px] font-[650] tracking-[-0.02em]">{item.name}</h1>
              <p className="text-[12.5px] text-muted">
                <span className="font-mono">{item.sku}</span> · <Link href={`/app/products/${item.productId}`} className="hover:text-ink">Xem sản phẩm</Link>
              </p>
            </div>
          </div>
          <div className="flex items-end gap-6">
            <div>
              <p className="text-[12px] text-muted">Tồn hiện tại</p>
              <p className="num text-[28px] font-[650] leading-tight"><span>{item.onHand === null ? "—" : formatQty(item.onHand)}</span> <span className="text-[13px] font-normal text-muted">{item.baseUnit}</span></p>
            </div>
            <div className="pb-1">
              <span className={`badge badge-dot ${tone}`}>{STOCK_STATUS_LABEL[item.status]}</span>
              <p className="mt-1 text-[12px] text-muted">{item.lastCountedAt ? `Đếm ${formatDateTime(item.lastCountedAt)}` : "Chưa kiểm kê"}</p>
            </div>
          </div>
        </div>
        {(canMove || canCount) && (
          <div className="mt-4 flex flex-wrap gap-2 border-t border-line-soft pt-4">
            <StockActionDrawer storeId={store.id} item={stockItem} mode="count" canMove={canMove} canCount={canCount} trigger={{ label: item.onHand === null ? "Đếm lần đầu" : "Kiểm kê", className: "btn btn-primary btn-sm", icon: <ClipboardCheck size={15} /> }} />
            <StockActionDrawer storeId={store.id} item={stockItem} mode="move" canMove={canMove} canCount={false} trigger={{ label: "Ghi biến động", className: "btn btn-ghost btn-sm", icon: <PencilLine size={15} /> }} />
          </div>
        )}
      </section>

      <section className="app-card overflow-hidden">
        <div className="card-head border-b border-line-soft px-5 py-4">
          <h2 className="card-title">Sổ kho</h2>
          <p className="text-[12.5px] text-muted">Mỗi dòng là một biến động; không dòng nào bị sửa hay xóa. Sai sót được sửa bằng dòng điều chỉnh.</p>
        </div>
        {movements.length === 0 ? (
          <EmptyState icon={History} title="Chưa có biến động" compact>
            Bấm “Đếm lần đầu” để ghi số tồn đầu cho sản phẩm này.
          </EmptyState>
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Thời điểm</th>
                    <th>Loại</th>
                    <th className="is-num">Thay đổi</th>
                    <th className="is-num">Tồn sau</th>
                    <th>Nguồn</th>
                    <th>Người ghi</th>
                    <th>Lý do</th>
                    <th><span className="sr-only">Thao tác</span></th>
                  </tr>
                </thead>
                <tbody>
                  {movements.map((m) => (
                    <tr key={m.id}>
                      <td className="whitespace-nowrap text-[12.5px] text-muted">{formatDateTime(m.happenedAt)}</td>
                      <td className="whitespace-nowrap">
                        {MOVEMENT_LABEL[m.type] ?? m.type}
                        {corrected.has(m.id) && <span className="badge badge-neutral ml-1.5">Đã điều chỉnh</span>}
                      </td>
                      <td className={`is-num num whitespace-nowrap font-[600] ${m.delta < 0 ? "text-danger" : "text-success"}`}>{m.delta > 0 ? "+" : ""}{formatQty(m.delta)}</td>
                      <td className="is-num num whitespace-nowrap">{formatQty(m.balanceAfter)}</td>
                      <td className="whitespace-nowrap text-muted">{SOURCE_LABEL[m.sourceType] ?? m.sourceType}</td>
                      <td className="max-w-[180px] truncate text-muted">{m.actorId ? actors.get(m.actorId) ?? "—" : "Hệ thống"}</td>
                      <td className="max-w-[220px] truncate text-muted" title={m.reason ?? undefined}>{m.reason ?? "—"}</td>
                      <td className="text-right">
                        {canCorrect && m.type !== "CORRECTION" && !corrected.has(m.id) && (
                          <CorrectMovementButton storeId={store.id} movementId={m.id} label={MOVEMENT_LABEL[m.type] ?? m.type} delta={m.delta} unit={item.baseUnit} />
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="divide-y divide-line-soft md:hidden">
              {movements.map((m) => (
                <li key={m.id} className="flex items-start gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-[14px] font-[560]">
                      {MOVEMENT_LABEL[m.type] ?? m.type}
                      {corrected.has(m.id) && <span className="badge badge-neutral ml-1.5">Đã điều chỉnh</span>}
                    </p>
                    <p className="text-[12px] text-muted">{formatDateTime(m.happenedAt)} · {SOURCE_LABEL[m.sourceType] ?? m.sourceType}</p>
                    {m.reason && <p className="mt-0.5 truncate text-[12px] text-muted">{m.reason}</p>}
                    {canCorrect && m.type !== "CORRECTION" && !corrected.has(m.id) && (
                      <div className="mt-2"><CorrectMovementButton storeId={store.id} movementId={m.id} label={MOVEMENT_LABEL[m.type] ?? m.type} delta={m.delta} unit={item.baseUnit} /></div>
                    )}
                  </div>
                  <div className="shrink-0 text-right">
                    <p className={`num text-[15px] font-[620] ${m.delta < 0 ? "text-danger" : "text-success"}`}>{m.delta > 0 ? "+" : ""}{formatQty(m.delta)}</p>
                    <p className="num text-[12px] text-muted">còn {formatQty(m.balanceAfter)}</p>
                  </div>
                </li>
              ))}
            </ul>
            <Pagination basePath={`/app/inventory/${productId}`} nextCursor={nextCursor} isFirst={!cursor} />
          </>
        )}
      </section>
    </>
  );
}
