import { describe, expect, it } from "vitest";
import { can, PERMISSIONS, type Permission } from "./permissions";

const OWNER_ONLY: Permission[] = [
  "order.approve",
  "order.reject",
  "order.cancel",
  "payment.record",
  "treasury.manage",
  "treasury.read",
  "members.manage",
  "audit.read",
  "store.update",
  "supplier.verifyPayout",
];

describe("permission matrix", () => {
  it("owner has every permission", () => {
    for (const p of PERMISSIONS) expect(can("OWNER", p)).toBe(true);
  });

  it.each(OWNER_ONLY)("only the owner may %s", (p) => {
    expect(can("MANAGER", p)).toBe(false);
    expect(can("STAFF", p)).toBe(false);
    expect(can("VIEWER", p)).toBe(false);
  });

  it("staff can record and draft but not edit product metadata or manage suppliers", () => {
    expect(can("STAFF", "product.create")).toBe(true);
    expect(can("STAFF", "order.receive")).toBe(true);
    expect(can("STAFF", "product.update")).toBe(false);
    expect(can("STAFF", "supplier.manage")).toBe(false);
    expect(can("STAFF", "quote.confirm")).toBe(false);
  });

  it("revenue, cost and profit are for the owner and managers", () => {
    for (const p of ["finance.read", "finance.manage"] as const) expect([can("MANAGER", p), can("STAFF", p), can("VIEWER", p)]).toEqual([true, false, false]);
  });

  it("whoever may not record the supplier's answer gets no link that gives it", () => {
    for (const p of ["order.supplierLink", "order.supplierConfirm"] as const) expect([can("OWNER", p), can("MANAGER", p), can("STAFF", p), can("VIEWER", p)]).toEqual([true, true, false, false]);
  });

  it("viewer is read-only", () => {
    const writes = PERMISSIONS.filter((p) => !p.endsWith(".read"));
    for (const p of writes) expect(can("VIEWER", p)).toBe(false);
  });
});
