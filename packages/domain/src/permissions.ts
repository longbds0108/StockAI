/**
 * Role-based permissions (spec §0.2, §7). Single source of truth for authorization.
 * Rule of thumb: STAFF can record and draft, never approve spending or change payees.
 */
export type Role = "OWNER" | "MANAGER" | "STAFF" | "VIEWER";

export const PERMISSIONS = [
  "store.read",
  "store.update",
  "members.read",
  "members.manage",
  "audit.read",
  "product.read",
  "product.create",
  "product.update",
  // reserved for later milestones; listed now so the matrix is reviewed once
  "inventory.read",
  "inventory.count",
  "inventory.move",
  /** reverse a recorded movement (compensating entry); not for staff */
  "inventory.correct",
  "import.run",
  "document.upload",
  "extraction.confirm",
  "forecast.read",
  "forecast.run",
  "supplier.read",
  "supplier.manage",
  "supplier.verifyPayout",
  "quote.create",
  "quote.confirm",
  "order.read",
  "order.create",
  "order.submit",
  "order.approve",
  "order.reject",
  "order.cancel",
  "order.supplierLink",
  "order.supplierConfirm",
  "order.receive",
  "payment.record",
  /** revenue, stock value, cost and gross profit */
  "finance.read",
  /** enter missing selling prices, refunds and costs */
  "finance.manage",
  "treasury.read",
  "treasury.manage",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const READ: Permission[] = [
  "store.read",
  "product.read",
  "inventory.read",
  "forecast.read",
  "supplier.read",
  "order.read",
];

const STAFF: Permission[] = [
  ...READ,
  "product.create",
  "inventory.count",
  "inventory.move",
  "import.run",
  "document.upload",
  "quote.create",
  "order.create",
  "order.submit",
  "order.supplierLink",
  "order.receive",
];

const MANAGER: Permission[] = [
  ...STAFF,
  "members.read",
  "product.update",
  "inventory.correct",
  "extraction.confirm",
  "forecast.run",
  "supplier.manage",
  "quote.confirm",
  "order.supplierConfirm",
  "finance.read",
  "finance.manage",
];

const MATRIX: Record<Role, ReadonlySet<Permission>> = {
  OWNER: new Set(PERMISSIONS),
  MANAGER: new Set(MANAGER),
  STAFF: new Set(STAFF),
  VIEWER: new Set(READ),
};

export function can(role: Role, permission: Permission): boolean {
  return MATRIX[role].has(permission);
}

export function permissionsFor(role: Role): Permission[] {
  return PERMISSIONS.filter((p) => MATRIX[role].has(p));
}
