import { getI18n, pageTitle } from "@/lib/i18n/server";
import Link from "@/components/ui/Link";
import { notFound } from "next/navigation";
import { ArrowLeft, ClipboardCheck, History, PencilLine } from "lucide-react";
import { ProductAvatar } from "@/components/app/ProductAvatar";
import { CorrectMovementButton } from "@/components/app/inventory/CorrectMovementButton";
import { StockActionDrawer } from "@/components/app/inventory/StockActionDrawer";
import { SetCostButton } from "@/components/app/finance/FinanceForms";
import { EmptyState } from "@/components/ui/EmptyState";
import { Pagination } from "@/components/ui/Pagination";
import { getAppContext } from "@/lib/server/active-store";
import { getDb } from "@/lib/server/db";
import { hasPermission, isUuid, requireStoreAccess } from "@/lib/server/permissions/access";
import { productCostSummary } from "@/lib/server/services/finance";
import { countedSince, getInventoryItem, listMovements, type CountSince } from "@/lib/server/services/inventory";
import { COST_BASIS_LABEL, COST_GAP_LABEL, MOVEMENT_LABEL, STOCK_STATUS_LABEL } from "@/lib/i18n/labels";

export const generateMetadata = pageTitle("inventory.stockHistoryPageTitle");

const SOURCE_LABEL: Record<string, string> = { MANUAL: "common.manualEntry", COUNT: "common.stockCount", IMPORT: "inventory.fileImport", DOCUMENT: "common.documents" };

export default async function InventoryItemPage({ params, searchParams }: { params: Promise<{ productId: string }>; searchParams: Promise<{ cursor?: string }> }) {
  const { t, fmt } = await getI18n();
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
  const cost = hasPermission(access, "finance.read") ? await productCostSummary(access, productId, 20) : null;
  const canMove = hasPermission(access, "inventory.move");
  const canCount = hasPermission(access, "inventory.count");
  const canCorrect = hasPermission(access, "inventory.correct");
  const counted = canCorrect ? await countedSince(getDb(), access.storeId, movements.map((m) => m.id)) : new Map<string, CountSince>();
  const stockItem = { productId: item.productId, name: item.name, sku: item.sku, baseUnit: item.baseUnit, onHand: item.onHand, version: item.version };
  const tone = { UNKNOWN: "badge-neutral", OUT: "badge-danger", LOW: "badge-warning", OK: "badge-success" }[item.status];

  return (
    <>
      <Link href="/app/inventory" className="mb-4 inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-ink">
        <ArrowLeft size={15} />{" "}{t("common.inventory")}
      </Link>

      <section className="app-card mb-5 p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <ProductAvatar name={item.name} size={48} />
            <div className="min-w-0">
              <h1 className="truncate text-[20px] font-[650] tracking-[-0.02em]">{item.name}</h1>
              <p className="text-[12.5px] text-muted">
                <span className="font-mono">{item.sku}</span> · <Link href={`/app/products/${item.productId}`} className="hover:text-ink">{t("inventory.viewProduct")}</Link>
              </p>
            </div>
          </div>
          <div className="flex items-end gap-6">
            <div>
              <p className="text-[12px] text-muted">{t("common.currentStock")}</p>
              <p className="num text-[28px] font-[650] leading-tight"><span>{item.onHand === null ? "—" : fmt.qty(item.onHand)}</span> <span className="text-[13px] font-normal text-muted">{fmt.unit(item.baseUnit)}</span></p>
            </div>
            <div className="pb-1">
              <span className={`badge badge-dot ${tone}`}>{t(STOCK_STATUS_LABEL[item.status])}</span>
              <p className="mt-1 text-[12px] text-muted">{item.lastCountedAt ? t("inventory.counted", { lastCountedAt: fmt.dateTime(item.lastCountedAt) }) : t("common.neverCounted")}</p>
            </div>
          </div>
        </div>
        {(canMove || canCount) && (
          <div className="mt-4 flex flex-wrap gap-2 border-t border-line-soft pt-4">
            <StockActionDrawer storeId={store.id} item={stockItem} mode="count" canMove={canMove} canCount={canCount} trigger={{ label: item.onHand === null ? t("common.firstCount") : t("common.stockCount"), className: "btn btn-primary btn-sm", icon: <ClipboardCheck size={15} /> }} />
            <StockActionDrawer storeId={store.id} item={stockItem} mode="move" canMove={canMove} canCount={false} trigger={{ label: t("common.recordMovement"), className: "btn btn-ghost btn-sm", icon: <PencilLine size={15} /> }} />
          </div>
        )}
      </section>

      {cost && (cost.onHand > 0 || cost.history.length > 0) && (
        <section id="cost" className="app-card mb-5 overflow-hidden scroll-mt-20">
          <div className="card-head flex-wrap">
            <h2 className="card-title">{t("finance.costAndValue")}</h2>
            {cost.onHand > 0 && hasPermission(access, "finance.manage") && <SetCostButton storeId={store.id} product={{ productId, name: item.name, baseUnit: item.baseUnit, onHand: cost.onHand }} known={cost.valueMinor !== null} />}
          </div>
          <dl className="grid grid-cols-2 gap-4 px-5 py-4">
            <div><dt className="text-[12px] text-muted">{t("finance.averageCost")}</dt><dd className="num text-[18px]">{cost.averageMinor === null ? "—" : fmt.money(cost.averageMinor, cost.currency!)}</dd></div>
            <div><dt className="text-[12px] text-muted">{t("dashboard.stockValue")}</dt><dd className="num text-[18px]">{cost.valueMinor === null ? "—" : fmt.money(cost.valueMinor, cost.currency!)}</dd></div>
          </dl>
          {cost.quality.gap && <p className="alert-info mx-5 mb-4">{t(COST_GAP_LABEL[cost.quality.gap])}</p>}
          {cost.history.length > 0 && (
            <details className="border-t border-line-soft">
              <summary className="cursor-pointer px-5 py-3 text-[13px] text-muted hover:text-ink">{t("finance.costHistory")}</summary>
              <div className="overflow-x-auto">
                <table className="data-table">
                  <thead><tr><th>{t("inventory.time")}</th><th>{t("inventory.type")}</th><th>{t("finance.costFrom")}</th><th className="is-num">{t("inventory.change")}</th><th className="is-num">{t("finance.valueChange")}</th><th className="is-num">{t("finance.averageAfter")}</th><th>{t("common.reason")}</th></tr></thead>
                  <tbody>
                    {cost.history.map((h) => (
                      <tr key={h.seq}>
                        <td className="whitespace-nowrap text-[12.5px] text-muted">{fmt.dateTime(h.at)}</td>
                        <td className="whitespace-nowrap">{h.type ? t(MOVEMENT_LABEL[h.type] ?? h.type) : t("finance.costEntered")}</td>
                        <td className="whitespace-nowrap text-muted">{t(COST_BASIS_LABEL[h.basis] ?? h.basis)}</td>
                        <td className="is-num whitespace-nowrap">{h.qtyDelta > 0 ? "+" : ""}{fmt.qty(h.qtyDelta)}</td>
                        <td className="is-num whitespace-nowrap">{h.valueDeltaMinor === null ? "—" : fmt.money(h.valueDeltaMinor, h.currency!)}</td>
                        <td className="is-num whitespace-nowrap">{h.averageMinor === null ? "—" : fmt.money(h.averageMinor, h.currency!)}</td>
                        <td className="max-w-[220px] truncate text-muted" title={h.reason ?? undefined}>{h.reason ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </section>
      )}

      <section className="app-card overflow-hidden">
        <div className="card-head border-b border-line-soft px-5 py-4">
          <h2 className="card-title">{t("inventory.stockLedger")}</h2>
          <p className="text-[12.5px] text-muted">{t("inventory.eachLineIsOneMovementNo")}</p>
        </div>
        {movements.length === 0 ? (
          <EmptyState icon={History} title={t("inventory.noMovementsYet")} compact>
            {t("inventory.pressFirstCountToRecordOpening")}
          </EmptyState>
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t("inventory.time")}</th>
                    <th>{t("inventory.type")}</th>
                    <th className="is-num">{t("inventory.change")}</th>
                    <th className="is-num">{t("inventory.stockAfter")}</th>
                    <th>{t("inventory.source")}</th>
                    <th>{t("inventory.recordedBy")}</th>
                    <th>{t("common.reason")}</th>
                    <th><span className="sr-only">{t("common.action")}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {movements.map((m) => (
                    <tr key={m.id}>
                      <td className="whitespace-nowrap text-[12.5px] text-muted">{fmt.dateTime(m.happenedAt)}</td>
                      <td className="whitespace-nowrap">
                        {t(MOVEMENT_LABEL[m.type] ?? m.type)}
                        {corrected.has(m.id) && <span className="badge badge-neutral ml-1.5">{t("inventory.corrected")}</span>}
                      </td>
                      <td className={`is-num num whitespace-nowrap font-[600] ${m.delta < 0 ? "text-danger" : "text-success"}`}>{m.delta > 0 ? "+" : ""}{fmt.qty(m.delta)}</td>
                      <td className="is-num num whitespace-nowrap">{fmt.qty(m.balanceAfter)}</td>
                      <td className="whitespace-nowrap text-muted">{t(SOURCE_LABEL[m.sourceType] ?? m.sourceType)}</td>
                      <td className="max-w-[180px] truncate text-muted">{m.actorId ? actors.get(m.actorId) ?? "—" : t("common.system")}</td>
                      <td className="max-w-[220px] truncate text-muted" title={m.reason ?? undefined}>{m.reason ?? "—"}</td>
                      <td className="text-right">
                        {canCorrect && m.type !== "CORRECTION" && !corrected.has(m.id) && (
                          <CorrectMovementButton storeId={store.id} movementId={m.id} label={t(MOVEMENT_LABEL[m.type] ?? m.type)} delta={m.delta} unit={fmt.unit(item.baseUnit)} countedSince={counted.get(m.id)} />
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
                      {t(MOVEMENT_LABEL[m.type] ?? m.type)}
                      {corrected.has(m.id) && <span className="badge badge-neutral ml-1.5">{t("inventory.corrected")}</span>}
                    </p>
                    <p className="text-[12px] text-muted">{fmt.dateTime(m.happenedAt)} · {t(SOURCE_LABEL[m.sourceType] ?? m.sourceType)}</p>
                    {m.reason && <p className="mt-0.5 truncate text-[12px] text-muted">{m.reason}</p>}
                    {canCorrect && m.type !== "CORRECTION" && !corrected.has(m.id) && (
                      <div className="mt-2"><CorrectMovementButton storeId={store.id} movementId={m.id} label={t(MOVEMENT_LABEL[m.type] ?? m.type)} delta={m.delta} unit={fmt.unit(item.baseUnit)} countedSince={counted.get(m.id)} /></div>
                    )}
                  </div>
                  <div className="shrink-0 text-right">
                    <p className={`num text-[15px] font-[620] ${m.delta < 0 ? "text-danger" : "text-success"}`}>{m.delta > 0 ? "+" : ""}{fmt.qty(m.delta)}</p>
                    <p className="num text-[12px] text-muted">{t("inventory.left", { balanceAfter: fmt.qty(m.balanceAfter) })}</p>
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
