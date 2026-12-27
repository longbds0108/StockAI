import { chainConfig } from "../chain/config";
import { getDb } from "../db";
import { hasPermission, type StoreAccess } from "../permissions/access";

/**
 * Where the store stands in the first setup, read from its real records on every visit: whoever leaves half-way comes
 * back to the first step that is missing, and nothing (wallet, vault) can be made twice.
 */
export const SETUP_STEPS = ["STORE", "PRODUCTS", "VAULT", "BUDGET", "START"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];
/** Which stores left the wallet for later. A preference of this browser, not a fact about the store. */
export const SKIP_COOKIE = "stockai_skip_vault";

export async function getSetup(access: StoreAccess, skipped: string) {
  const db = getDb();
  const where = { storeId: access.storeId };
  const [store, products, counted, wallet, vault, budget] = await Promise.all([
    db.store.findUniqueOrThrow({ where: { id: access.storeId }, select: { mode: true } }),
    db.product.count({ where: { ...where, active: true } }),
    db.inventoryBalance.count({ where: { ...where, product: { active: true } } }),
    db.ownerWallet.findUnique({ where, select: { address: true } }),
    db.chainVault.findUnique({ where, select: { state: true } }),
    db.storeBudget.findUnique({ where, select: { version: true } }),
  ]);
  const s = vault?.state as { free?: string; locked?: string; maxOrder?: string } | null;
  const arc = store.mode === "ARC_TESTNET";
  const money = {
    wallet: wallet !== null,
    vault: vault !== null,
    funded: s !== null && s !== undefined && (s.free !== "0" || s.locked !== "0"),
    limits: s !== null && s !== undefined && s.maxOrder !== undefined && s.maxOrder !== "0",
  };
  const vaultReady = money.wallet && money.vault && money.funded && money.limits;
  // only the owner opens the wallet and sets the budget; nobody else is asked for it
  const steps = SETUP_STEPS.filter((x) => (x === "VAULT" ? arc && hasPermission(access, "treasury.manage") : x === "BUDGET" ? hasPermission(access, "order.approve") && hasPermission(access, "finance.read") : true));
  const done: Record<SetupStep, boolean> = { STORE: true, PRODUCTS: products > 0, VAULT: vaultReady, BUDGET: money.vault || budget !== null, START: false };
  const later = skipped.split(",").includes(access.storeId);
  const current = steps.find((x) => !done[x] && !(x === "VAULT" && later)) ?? "START";
  return { steps, done, current, later: later && !vaultReady, products, counted, money, vaultAvailable: chainConfig() !== null };
}
export type Setup = Awaited<ReturnType<typeof getSetup>>;

/** What is still missing before the first purchase order. Null: there was one already, or this person does not order. */
export async function firstOrderPath(access: StoreAccess, setup: Pick<Setup, "products" | "counted">) {
  if (!hasPermission(access, "order.create") || !hasPermission(access, "supplier.read")) return null;
  const db = getDb();
  const where = { storeId: access.storeId };
  const [orders, sales, quote, supplier] = await Promise.all([
    db.purchaseOrder.findFirst({ where, select: { id: true } }),
    db.dailySale.findFirst({ where, select: { id: true } }),
    db.quote.findFirst({ where: { ...where, status: "CONFIRMED", expiresAt: { gt: new Date() } }, select: { id: true } }),
    db.supplier.findFirst({ where: { ...where, status: "ACTIVE" }, orderBy: { createdAt: "desc" }, select: { id: true } }),
  ]);
  if (orders) return null;
  const steps: { key: "count" | "sales" | "price" | "order"; done: boolean }[] = [
    { key: "count", done: setup.products > 0 && setup.counted >= setup.products },
    { key: "sales", done: sales !== null },
    { key: "price", done: quote !== null },
    { key: "order", done: false },
  ];
  return { steps, supplierId: supplier?.id ?? null };
}
export type FirstOrderPath = NonNullable<Awaited<ReturnType<typeof firstOrderPath>>>;
