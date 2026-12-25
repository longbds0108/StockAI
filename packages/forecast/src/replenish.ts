import { addDays, diffDays, type YMD } from "./dates";

/**
 * Deterministic replenishment rules (spec M2). No LLM, no random numbers.
 *
 *   μ      average demand per day (base units)          σ  daily standard deviation of recorded sales
 *   L      lead time in days (product setting)          R  review period in days (product setting)
 *   z      1.645, a 95% cycle service level
 *   SS     safety stock = max(owner's minimum, ceil(z · σ · √(L + R)))
 *   ROP    reorder point = ceil(μ · L + SS)             (lead-time demand plus safety stock)
 *   S      order-up-to level = ceil(μ · (L + R) + SS)
 *   Q      order quantity = S − on hand, raised to MOQ, rounded up to pack size; only when on hand ≤ ROP
 *   DOS    days of supply = on hand / μ
 *
 * The owner's minimum and maximum (optional) come on top:
 *   minimum  the reorder point is never below it, and the order fills up to at least the minimum
 *   maximum  the order-up-to level is never above it; when MOQ or pack size push the order past it, the flag
 *            ABOVE_MAX asks a person to decide (nothing is cut silently)
 * Without any demand estimate only the minimum and maximum are applied: order when the position is at or below the
 * minimum, up to the maximum (or the minimum when there is none).
 *
 * Position = on hand + on order. On order counts only inbound quantities with a reliable status (supplier
 * confirmed, awaiting delivery or partly received; M3). The reorder decision and Q use the position; days of
 * supply and the stock-out date use on hand only. When on-order data is not supplied (undefined or null) the
 * position is on hand and the result carries NO_OPEN_ORDER_DATA. Expected cost uses the last confirmed invoice
 * unit price per base unit.
 */
export const SERVICE_Z = 1.645;
export const OVERSTOCK_DAYS = 60;
export const DEAD_STOCK_MIN_DAYS = 30;

export type RiskCode = "NO_DATA" | "STOCKOUT" | "DEAD_STOCK" | "HIGH" | "MEDIUM" | "OVERSTOCK" | "OK";

export type ReplenishInput = {
  asOf: YMD;
  onHand: number;
  /** null when there is no demand estimate at all */
  mu: number | null;
  /** null when fewer than 3 recorded days */
  sigma: number | null;
  leadDays: number;
  reviewDays: number;
  userSafetyStock: number;
  moq: number | null;
  packSize: number;
  /** owner's limits in base units; undefined or null = none */
  minQty?: number | null;
  maxQty?: number | null;
  /** counts older than this are old (default 14 days) */
  staleCountDays?: number;
  unitCostMinor: bigint | null;
  lastCountedAt: YMD | null;
  /** recorded days and sold quantity in the last 60 days, for the dead-stock rule */
  recent60: { observedDays: number; qty: number };
  /** undefined or null: no open-order data supplied (flag NO_OPEN_ORDER_DATA); otherwise the inbound quantity */
  onOrder?: number | null;
};

export type ReplenishOut = {
  leadDays: number;
  reviewDays: number;
  safetyStockCalc: number | null;
  safetyStock: number;
  leadTimeDemand: number | null;
  reorderPoint: number | null;
  orderUpTo: number | null;
  reorderQty: number;
  orderRecommended: boolean;
  daysOfSupply: number | null;
  stockoutDate: YMD | null;
  risk: RiskCode;
  flags: string[];
  expectedCostMinor: bigint | null;
  /** inbound quantity counted in the position (0 when no open-order data) */
  onOrder: number;
  /** on hand + on order, the quantity the reorder rule compares with the reorder point */
  position: number;
};

export const FLAG_TEXT: Record<string, string> = {
  NO_OPEN_ORDER_DATA: "Chưa có dữ liệu đơn đang về, nên đề xuất chưa trừ hàng đã đặt.",
  STALE_COUNT: "Tồn kho chưa được kiểm kê gần đây.",
  NO_SIGMA: "Chưa đủ ngày bán để ước lượng biến động; tồn an toàn chỉ theo mức bạn nhập.",
  NO_UNIT_COST: "Chưa có đơn giá từ hóa đơn đã xác nhận, nên chưa tính được chi phí.",
  MIN_STOCK: "Đã áp dụng mức tồn tối thiểu bạn đặt.",
  MAX_STOCK: "Đã giới hạn theo mức tồn tối đa bạn đặt.",
  ABOVE_MAX: "Số lượng tối thiểu hoặc quy cách đóng gói làm đơn vượt mức tồn tối đa. Hãy tự quyết định số lượng.",
  NO_STOCK_COUNT: "Chưa có số tồn. Hãy kiểm kê để có đề xuất nhập hàng.",
};

export function replenishment(input: ReplenishInput): ReplenishOut {
  const { asOf, onHand, leadDays: L, reviewDays: R } = input;
  const mu = input.mu === null ? null : Math.max(0, input.mu);
  const hasOpenOrderData = input.onOrder !== undefined && input.onOrder !== null;
  const onOrder = hasOpenOrderData ? Math.max(0, input.onOrder as number) : 0;
  const position = onHand + onOrder;
  const flags: string[] = hasOpenOrderData ? [] : ["NO_OPEN_ORDER_DATA"];
  const staleCount = input.lastCountedAt === null || diffDays(input.lastCountedAt, asOf) > (input.staleCountDays ?? 14);
  if (staleCount) flags.push("STALE_COUNT");
  if (input.sigma === null) flags.push("NO_SIGMA");

  const safetyStockCalc = input.sigma === null ? null : Math.ceil(SERVICE_Z * input.sigma * Math.sqrt(L + R));
  const safetyStock = Math.max(input.userSafetyStock, safetyStockCalc ?? 0);

  let leadTimeDemand: number | null = null;
  let reorderPoint: number | null = null;
  let orderUpTo: number | null = null;
  let daysOfSupply: number | null = null;
  let stockoutDate: YMD | null = null;
  let orderRecommended = false;
  let reorderQty = 0;

  const min = input.minQty ?? null;
  const max = input.maxQty ?? null;
  if (mu !== null) {
    leadTimeDemand = mu * L;
    reorderPoint = Math.ceil(mu * L + safetyStock);
    orderUpTo = Math.ceil(mu * (L + R) + safetyStock);
    daysOfSupply = mu > 0 ? onHand / mu : null;
    if (onHand <= 0) stockoutDate = asOf;
    else if (mu > 0) stockoutDate = addDays(asOf, Math.floor(onHand / mu));
  } else if (min !== null) {
    reorderPoint = min;
    orderUpTo = max ?? min;
  }

  if (reorderPoint !== null && orderUpTo !== null) {
    if (min !== null && (mu === null || min > reorderPoint)) {
      reorderPoint = min;
      orderUpTo = Math.max(orderUpTo, min);
      flags.push("MIN_STOCK");
    }
    if (max !== null && orderUpTo > max) {
      orderUpTo = max;
      flags.push("MAX_STOCK");
    }
    orderRecommended = position <= reorderPoint;
    if (orderRecommended) {
      let q = Math.max(0, orderUpTo - position);
      if (q > 0 && input.moq !== null) q = Math.max(q, input.moq);
      if (q > 0 && input.packSize > 1) q = Math.ceil(q / input.packSize) * input.packSize;
      reorderQty = q;
      orderRecommended = q > 0;
      if (max !== null && q > 0 && position + q > max) flags.push("ABOVE_MAX");
    }
  }

  // risk: the first rule that applies wins
  let risk: RiskCode;
  const dead = input.recent60.observedDays >= DEAD_STOCK_MIN_DAYS && input.recent60.qty === 0;
  if (onHand <= 0) risk = "STOCKOUT";
  else if (dead) risk = "DEAD_STOCK";
  else if (mu === null) risk = orderRecommended ? "MEDIUM" : max !== null && onHand > max ? "OVERSTOCK" : "NO_DATA";
  else if (mu === 0) risk = orderRecommended ? "MEDIUM" : max !== null && onHand > max ? "OVERSTOCK" : "OK";
  else if (daysOfSupply! < L) risk = "HIGH"; // runs out before a delivery ordered today could arrive
  else if (orderRecommended) risk = "MEDIUM";
  else if (daysOfSupply! > OVERSTOCK_DAYS || (max !== null && onHand > max)) risk = "OVERSTOCK";
  else risk = "OK";

  const expectedCostMinor =
    orderRecommended && reorderQty > 0 && input.unitCostMinor !== null ? input.unitCostMinor * BigInt(reorderQty) : null;
  if (orderRecommended && input.unitCostMinor === null) flags.push("NO_UNIT_COST");

  return {
    leadDays: L,
    reviewDays: R,
    safetyStockCalc,
    safetyStock,
    leadTimeDemand,
    reorderPoint,
    orderUpTo,
    reorderQty,
    orderRecommended,
    daysOfSupply: daysOfSupply === null ? null : Math.round(daysOfSupply * 100) / 100,
    stockoutDate,
    risk,
    flags,
    expectedCostMinor,
    onOrder,
    position,
  };
}

/** Product never counted: stock is unknown, so no point, order or risk number is produced. */
export function noStockReplenishment(leadDays: number, reviewDays: number): ReplenishOut {
  return {
    leadDays,
    reviewDays,
    safetyStockCalc: null,
    safetyStock: 0,
    leadTimeDemand: null,
    reorderPoint: null,
    orderUpTo: null,
    reorderQty: 0,
    orderRecommended: false,
    daysOfSupply: null,
    stockoutDate: null,
    risk: "NO_DATA",
    flags: ["NO_STOCK_COUNT"],
    expectedCostMinor: null,
    onOrder: 0,
    position: 0,
  };
}
