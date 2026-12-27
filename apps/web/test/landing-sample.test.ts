import { describe, expect, it } from "vitest";
import * as s from "@/lib/landing/sample";

/** The mockups on the landing page tell one story. These are the figures the owner gave for it. */
describe("landing page sample data", () => {
  it("Coca-Cola: days left, reorder point, target and order size", () => {
    expect(s.COLA).toMatchObject({ onHand: 18, perDay: 12, daysLeft: 1.5, reorderPoint: 36, target: 72, gap: 54, packs: 5, units: 60 });
    expect(s.FORECAST_TOTAL).toBe(84);
    expect(s.FORECAST).toHaveLength(7);
    expect(s.SOLD.slice(-3)).toEqual(s.HISTORY.filter((m) => m.kind === "sold").map((m) => -m.qty));
    expect(s.CATEGORIES.reduce((sum, c) => sum + c.share, 0)).toBe(100);
  });
  it("supplier A arrives before the shelf is empty, B after it", () => {
    expect(s.SUPPLIER_A.total).toBe(1_920);
    expect(s.SUPPLIER_B.total).toBe(1_820);
    expect(s.SUPPLIER_A.days).toBeLessThan(s.COLA.daysLeft);
    expect(s.SUPPLIER_B.days).toBeGreaterThan(s.COLA.daysLeft);
  });
  it("amounts are in USDC, as in the app", () => {
    expect(s.sampleFormats("en").money(s.SUPPLIER_A.total)).toBe("19.20 USDC");
    expect(s.sampleFormats("vi").money(s.SUPPLIER_A.total)).toBe("19,20 USDC");
    expect(s.sampleFormats("vi").moneyRound(s.STOCK_VALUE)).toBe("7.300 USDC");
  });
  it("stock history ends at the stock on hand", () => {
    expect(s.HISTORY.map((m) => m.balance)).toEqual([30, 54, 42, 30, 18]);
    expect(s.COLA_WEEK.map((d) => d.stock)).toEqual([30, 42, 30, 18, 6, 0]);
  });
  it("orders and dates", () => {
    expect(s.ORDERS.map((o) => [o.code, o.item, o.status])).toEqual([["PO-1042", "landing.item.cola", "approval"], ["PO-1039", "landing.item.eggs", "arriving"], ["PO-1038", "landing.item.cola", "received"]]);
    expect([s.OPEN_ORDERS, s.WAITING, s.RECEIPT.qty]).toEqual([2, 1, 24]);
    expect(s.sampleFormats("en").date(s.TODAY)).toBe("Thu, 24 Dec");
    expect(s.sampleFormats("en").weekdayLong(s.FRIDAY)).toBe("Friday");
  });
});
