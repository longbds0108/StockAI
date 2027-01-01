import { HOLDS_ESCROW } from "@stockai/chain/states";
import { AppError, isUiLanguage, languageOf } from "@stockai/shared";
import { isUniqueViolation } from "@stockai/db";
import { getDb } from "../db";
import { hasPermission, isUuid, type StoreAccess } from "../permissions/access";
import { recordAudit } from "./audit";
import { supplierEscrow } from "./supplier-escrow";
import { withStoreLock, type Tx } from "./procurement-common";
import { loadOrder, transition } from "./orders";
import { hashLinkToken, LINK_DEFAULT_HOURS, newLinkToken, supplierLinkUrl } from "../procurement/links";
import { nextStatus, type OrderStatus } from "../procurement/state";
import { amountOut, minorFromInput, qtyFromInput } from "../procurement/money";
import { type Region, regionOf } from "../../i18n/core";
import { makeI18n } from "../../i18n/texts";
import { storeI18n } from "../text";

/**
 * Supplier confirmation without an account (spec 6.1, B4). A link is a bearer token: it proves possession of the
 * link, not identity. It is scoped to one order and one revision, expires, can be revoked, and can be answered once.
 * An answered link still shows that order, with an end of its own (stillFollowed), and can be revoked as well.
 * The supplier's answer is stored with its source. The owner's phone or Zalo answer is stored separately.
 */

/** The supplier reads in their own language (else the store's), with the store's formats and time zone. */
export const supplierRegion = (store: { locale: string; country: string | null; timezone: string; currency: string; unitSystem: string }, supplier: { language: string | null }): Region =>
  regionOf(store, isUiLanguage(supplier.language) ? supplier.language : languageOf(store.locale));
const STORE_REGION = { name: true, locale: true, country: true, timezone: true, currency: true, unitSystem: true, mode: true } as const;

/** The message the owner copies to the supplier. */
export function buildZaloText(input: {
  region: Region;
  storeName: string;
  supplierName: string;
  number: string;
  currency: string;
  lines: { productName: string; baseUnit: string; qtyOrdered: number; unitPriceMinor: bigint; lineTotalMinor: bigint }[];
  shippingFeeMinor: bigint;
  totalMinor: bigint;
  expectedDeliveryDate: string;
  url?: string | null;
  expiresAt?: Date | null;
}): string {
  const { t, fmt } = makeI18n(input.region);
  const money = (v: bigint) => fmt.money(v, input.currency);
  const parts = [
    t("supplierMessage.greeting", { supplier: input.supplierName, store: input.storeName, number: input.number }),
    ...input.lines.map((l) => `- ${l.productName}: ${l.qtyOrdered} ${l.baseUnit} × ${money(l.unitPriceMinor)} = ${money(l.lineTotalMinor)}`),
    input.shippingFeeMinor > 0n ? t("supplierMessage.shipping", { amount: money(input.shippingFeeMinor) }) : null,
    t("supplierMessage.total", { amount: money(input.totalMinor) }),
    t("supplierMessage.deliverBy", { date: fmt.day(input.expectedDeliveryDate) }),
    input.url
      ? `${t("supplierMessage.confirmAt", { url: input.url })}${input.expiresAt ? ` ${t("supplierMessage.expires", { date: fmt.dateTime(input.expiresAt) })}` : ""}`
      : t("supplierMessage.reply"),
  ];
  return parts.filter((p): p is string => p !== null).join("\n");
}

export async function orderZaloText(access: StoreAccess, orderId: string, url?: string | null, expiresAt?: Date | null) {
  if (!hasPermission(access, "order.read")) throw new AppError("FORBIDDEN", "You do not have permission for this action");
  const db = getDb();
  const o = await loadOrder(db as unknown as Tx, access.storeId, orderId);
  const [store, supplier] = await Promise.all([
    db.store.findUniqueOrThrow({ where: { id: access.storeId }, select: STORE_REGION }),
    db.supplier.findUniqueOrThrow({ where: { id: o.supplierId }, select: { name: true, language: true } }),
  ]);
  const products = await db.product.findMany({ where: { id: { in: o.lines.map((l) => l.productId) } }, select: { id: true, name: true, baseUnit: true } });
  const byId = new Map(products.map((p) => [p.id, p]));
  return buildZaloText({
    region: supplierRegion(store, supplier),
    storeName: store.name,
    supplierName: supplier.name,
    number: o.number,
    currency: o.currency,
    lines: o.lines.map((l) => ({
      productName: byId.get(l.productId)?.name ?? "",
      baseUnit: byId.get(l.productId)?.baseUnit ?? "",
      qtyOrdered: l.qtyOrdered,
      unitPriceMinor: l.unitPriceMinor,
      lineTotalMinor: l.lineTotalMinor,
    })),
    shippingFeeMinor: o.shippingFeeMinor,
    totalMinor: o.totalMinor,
    expectedDeliveryDate: o.expectedDeliveryDate.toISOString().slice(0, 10),
    url,
    expiresAt,
  });
}

export async function createSupplierLink(access: StoreAccess, orderId: string, input: { hours?: unknown }, requestId?: string) {
  if (!hasPermission(access, "order.supplierLink")) throw new AppError("FORBIDDEN", "You do not have permission for this action");
  const hours = input.hours === undefined ? LINK_DEFAULT_HOURS : qtyFromInput(input.hours, "hours");
  if (hours < 1 || hours > 168) throw new AppError("VALIDATION_FAILED", "Link lifetime is 1 to 168 hours", [{ path: "hours", message: "1 to 168" }]);
  return withStoreLock(access.storeId, async (tx) => {
    const o = await loadOrder(tx, access.storeId, orderId);
    // later links only follow an escrow: the supplier confirms and ships on the chain from the same page
    const escrow = o.status === "APPROVED" ? 0 : await tx.escrowOrder.count({ where: { storeId: access.storeId, orderId: o.id, term: { orderRevision: o.revision } } });
    if (o.status !== "APPROVED" && escrow === 0) throw new AppError("INVALID_TRANSITION", "A confirmation link can be created only for an approved order", { status: o.status });
    // one live link per order: creating a new one revokes the old ones, answered or not
    await tx.supplierLink.updateMany({ where: { orderId: o.id, storeId: access.storeId, revokedAt: null }, data: { revokedAt: new Date() } });
    const token = newLinkToken();
    const expiresAt = new Date(Date.now() + hours * 3_600_000);
    const link = await tx.supplierLink.create({
      data: { storeId: access.storeId, orderId: o.id, revision: o.revision, tokenHash: hashLinkToken(token), expiresAt, createdBy: access.userId },
    });
    await recordAudit(tx, {
      storeId: access.storeId,
      actorId: access.userId,
      action: "supplier_link.create",
      resource: "supplier_link",
      resourceId: link.id,
      after: { orderId: o.id, revision: o.revision, expiresAt: expiresAt.toISOString() },
      requestId,
    });
    const url = supplierLinkUrl(token);
    const text = await orderZaloText(access, o.id, url, expiresAt);
    return { id: link.id, url, expiresAt: expiresAt.toISOString(), zaloText: text, revision: o.revision };
  });
}

export async function revokeSupplierLinks(access: StoreAccess, orderId: string, requestId?: string) {
  if (!hasPermission(access, "order.supplierLink")) throw new AppError("FORBIDDEN", "You do not have permission for this action");
  if (!isUuid(orderId)) throw new AppError("NOT_FOUND", "Order not found");
  return getDb().$transaction(async (tx) => {
    const o = await loadOrder(tx, access.storeId, orderId);
    const res = await tx.supplierLink.updateMany({ where: { orderId: o.id, storeId: access.storeId, revokedAt: null }, data: { revokedAt: new Date() } });
    await recordAudit(tx, { storeId: access.storeId, actorId: access.userId, action: "supplier_link.revoke", resource: "purchase_order", resourceId: o.id, after: { revoked: res.count }, requestId });
    return { revoked: res.count };
  });
}

/* ---------------- public side (no session) ---------------- */

/** how long after the delivery deadline an answered link still shows the order */
const FOLLOW_AFTER_MS = 30 * 86_400_000;

/**
 * An answered link stays open past its own time, because the supplier follows the order with it: until 30 days after the
 * delivery deadline, and as long as the money of this very revision is held in the vault.
 */
async function stillFollowed(link: { storeId: string; orderId: string; revision: number; order: { revision: number; deliveryDeadline: Date } }): Promise<boolean> {
  if (link.order.revision !== link.revision) return false;
  if (Date.now() < link.order.deliveryDeadline.getTime() + FOLLOW_AFTER_MS) return true;
  return (await getDb().escrowOrder.count({ where: { storeId: link.storeId, orderId: link.orderId, state: { in: [...HOLDS_ESCROW] }, term: { orderRevision: link.revision } } })) > 0;
}

export async function findLink(token: string) {
  if (!/^[A-Za-z0-9_-]{30,80}$/.test(token)) throw new AppError("LINK_INVALID", "This link is not valid");
  const link = await getDb().supplierLink.findUnique({ where: { tokenHash: hashLinkToken(token) }, include: { order: { select: { revision: true, deliveryDeadline: true } } } });
  if (!link) throw new AppError("LINK_INVALID", "This link is not valid");
  if (link.revokedAt) throw new AppError("LINK_REVOKED", "This link was cancelled by the store");
  if (link.expiresAt.getTime() <= Date.now() && !(link.usedAt && (await stillFollowed(link)))) throw new AppError("LINK_EXPIRED", "This link has expired");
  return link;
}

/** For everything but the answer itself: the link stands for the order as it was sent, never for a later version. */
export async function findCurrentLink(token: string) {
  const link = await findLink(token);
  if (link.order.revision !== link.revision) throw new AppError("LINK_STALE", "This order changed after the link was made. Ask the store for a new link.");
  return link;
}

async function previousAnswer(linkId: string) {
  const wish = await getDb().supplierChangeRequest.findUnique({ where: { linkId }, select: { at: true } });
  if (wish) return { decision: "CHANGE_REQUESTED", at: wish.at.toISOString() };
  const prev = await getDb().supplierConfirmation.findFirst({ where: { linkId } });
  return prev ? { decision: prev.decision, at: prev.at.toISOString() } : null;
}

/** What the supplier sees. Only this order; the store is named only as the sender of the order. */
export async function viewSupplierLink(token: string) {
  const link = await findCurrentLink(token);
  const db = getDb();
  const order = await db.purchaseOrder.findUniqueOrThrow({
    where: { id: link.orderId },
    include: { supplier: { select: { name: true, language: true } }, lines: { include: { product: { select: { name: true, baseUnit: true } } }, orderBy: { id: "asc" } } },
  });
  const store = await db.store.findUniqueOrThrow({ where: { id: link.storeId }, select: STORE_REGION });
  const region = supplierRegion(store, order.supplier);
  // read-only: a GET never changes state (link previews and crawlers fetch this page too)
  const answer = link.usedAt ? await previousAnswer(link.id) : null;
  const view = {
    number: order.number,
    storeName: store.name,
    supplierName: order.supplier.name,
    status: order.status,
    revision: order.revision,
    expiresAt: link.expiresAt.toISOString(),
    expectedDeliveryDate: order.expectedDeliveryDate.toISOString().slice(0, 10),
    deliveryDeadline: order.deliveryDeadline.toISOString(),
    currency: order.currency,
    lines: order.lines.map((l) => ({
      productName: l.product.name,
      baseUnit: l.product.baseUnit,
      qtyOrdered: l.qtyOrdered,
      ...amountOut("unitPrice", l.unitPriceMinor),
      ...amountOut("lineTotal", l.lineTotalMinor),
    })),
    ...amountOut("subtotal", order.subtotalMinor),
    ...amountOut("shippingFee", order.shippingFeeMinor),
    ...amountOut("total", order.totalMinor),
  };
  const escrow = await supplierEscrow(link.storeId, order.id);
  /** this store holds the money first, so the supplier waits for that before sending goods */
  const holdsFirst = store.mode === "ARC_TESTNET";
  /** did the supplier prove where the money goes? Only that: this link never shows or changes an address (ADR-006 section 7). Null: not paid through a vault */
  const wallet = !holdsFirst || order.currency !== "USDC" ? null
    : escrow || (await db.supplierWallet.count({ where: { storeId: link.storeId, supplierId: order.supplierId, status: "VERIFIED" } })) > 0 ? ("PROVED" as const) : ("NEEDED" as const);
  if (answer) return { state: "ANSWERED" as const, answer, region, holdsFirst, wallet, order: view, escrow };
  if (escrow) return { state: "FOLLOW" as const, answer: null, region, holdsFirst, wallet, order: view, escrow };
  if (order.status !== "APPROVED") throw new AppError("LINK_STALE", "This order changed after the link was made. Ask the store for a new link.");
  return { state: "OPEN" as const, answer: null, region, holdsFirst, wallet, order: view, escrow: null };
}

/**
 * The supplier's answer. Atomic: the link is claimed with one conditional UPDATE, the answer and the order
 * transition are written in the same transaction. A repeat returns the first answer unchanged.
 */
/** Raised inside the answer transaction when the link was already used; the caller returns the first answer. */
class AlreadyAnswered extends Error {}

/** What a supplier may ask for. It is a wish: nothing in the order changes until the store edits and approves it again. */
export type ChangeProposal = { deliveryDate: string | null; lines: { productName: string; qty: number | null; unitPriceMinor: string | null }[] };

function readProposal(raw: unknown, lines: { productName: string; qtyOrdered: number; unitPriceMinor: bigint }[]): ChangeProposal {
  const p = (typeof raw === "object" && raw !== null ? raw : {}) as { deliveryDate?: unknown; lines?: unknown };
  const date = p.deliveryDate ? String(p.deliveryDate) : null;
  if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)))) throw new AppError("VALIDATION_FAILED", "Date must be YYYY-MM-DD", [{ path: "deliveryDate", message: "Invalid date" }]);
  const wanted = Array.isArray(p.lines) ? (p.lines as Record<string, unknown>[]) : [];
  return {
    deliveryDate: date,
    // lines are matched by position with what the page showed; only differences are kept
    lines: lines.flatMap((l, i) => {
      const w = wanted[i] ?? {};
      const qty = w.qty === undefined || w.qty === "" ? null : qtyFromInput(w.qty, `lines.${i}.qty`, false);
      const price = w.unitPriceMinor === undefined || w.unitPriceMinor === "" ? null : minorFromInput(w.unitPriceMinor, `lines.${i}.unitPriceMinor`);
      const change = { productName: l.productName, qty: qty === l.qtyOrdered ? null : qty, unitPriceMinor: price === null || price === l.unitPriceMinor ? null : price.toString() };
      return change.qty === null && change.unitPriceMinor === null ? [] : [change];
    }),
  };
}

export async function respondSupplierLink(token: string, input: { decision: unknown; note?: unknown; proposal?: unknown }, requestId?: string) {
  const decision = input.decision === "CONFIRMED" || input.decision === "REJECTED" || input.decision === "CHANGE_REQUESTED" ? input.decision : null;
  if (!decision) throw new AppError("VALIDATION_FAILED", "Choose an answer", [{ path: "decision", message: "CONFIRMED, REJECTED or CHANGE_REQUESTED" }]);
  const note = typeof input.note === "string" ? input.note.trim().slice(0, 300) || null : null;
  const link = await findLink(token);
  try {
    const result = await withStoreLock(link.storeId, async (tx) => {
      const claimed = await tx.$executeRaw`
        UPDATE supplier_links SET used_at = now()
         WHERE id = ${link.id}::uuid AND used_at IS NULL AND revoked_at IS NULL AND expires_at > now()`;
      if (claimed !== 1) {
        const current = await tx.supplierLink.findUnique({ where: { id: link.id }, select: { usedAt: true, revokedAt: true } });
        if (current?.usedAt) throw new AlreadyAnswered();
        if (current?.revokedAt) throw new AppError("LINK_REVOKED", "This link was cancelled by the store");
        throw new AppError("LINK_EXPIRED", "This link has expired");
      }
      const order = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: link.orderId }, include: { lines: { include: { product: { select: { name: true } } }, orderBy: { id: "asc" } } } });
      if (order.revision !== link.revision || order.status !== "APPROVED") {
        throw new AppError("LINK_STALE", "This order changed after the link was made");
      }
      if (decision === "CHANGE_REQUESTED") {
        const proposal = readProposal(input.proposal, order.lines.map((l) => ({ productName: l.product.name, qtyOrdered: l.qtyOrdered, unitPriceMinor: l.unitPriceMinor })));
        if (!proposal.deliveryDate && proposal.lines.length === 0 && !note) throw new AppError("VALIDATION_FAILED", "Say what should change", [{ path: "note", message: "Required" }]);
        const at = new Date();
        const row = await tx.supplierChangeRequest.create({ data: { storeId: link.storeId, orderId: order.id, revision: order.revision, linkId: link.id, note, proposal, at } });
        await tx.orderEvent.create({ data: { storeId: link.storeId, orderId: order.id, fromStatus: order.status, toStatus: order.status, action: "supplier_change_request", source: "SUPPLIER_LINK", actorId: null, note } });
        await recordAudit(tx, { storeId: link.storeId, actorId: null, action: "order.supplier_change_request", resource: "purchase_order", resourceId: order.id, after: { changeRequestId: row.id, proposal, note }, requestId });
        return { decision, at: at.toISOString(), replayed: false };
      }
      const { t } = await storeI18n(link.storeId, tx);
      const action = decision === "CONFIRMED" ? "supplier_confirm" : "supplier_reject";
      nextStatus(order.status as OrderStatus, action);
      const at = new Date();
      await tx.supplierConfirmation.create({
        data: { storeId: link.storeId, orderId: order.id, revision: order.revision, decision, source: "SUPPLIER_LINK", linkId: link.id, note, at },
      });
      await transition(tx, { id: order.id, storeId: order.storeId, status: order.status as OrderStatus, number: order.number }, action, {
        source: "SUPPLIER_LINK",
        actorId: null,
        note,
        requestId,
        data: decision === "CONFIRMED" ? { supplierConfirmedAt: at, supplierConfirmSource: "SUPPLIER_LINK" } : { canceledReason: `${t("orders.supplierDeclined")}${note ? `: ${note}` : ""}` },
      });
      return { decision, at: at.toISOString(), replayed: false };
    });
    return { state: "ANSWERED" as const, ...result };
  } catch (err) {
    if (err instanceof AlreadyAnswered || isUniqueViolation(err) || (err instanceof AppError && err.code === "VERSION_CONFLICT")) {
      const prev = await previousAnswer(link.id);
      if (prev) return { state: "ANSWERED" as const, decision: prev.decision, at: prev.at, replayed: true };
      if (err instanceof AlreadyAnswered) throw new AppError("LINK_STALE", "This order changed after the link was made");
    }
    throw err;
  }
}

/* ---------------- owner records a supplier's answer (phone or Zalo) ---------------- */

export async function recordOwnerAnswer(
  access: StoreAccess,
  orderId: string,
  input: { decision: unknown; note?: unknown; reference?: unknown },
  requestId?: string,
) {
  if (!hasPermission(access, "order.supplierConfirm")) throw new AppError("FORBIDDEN", "You do not have permission for this action");
  const decision = input.decision === "CONFIRMED" || input.decision === "REJECTED" ? input.decision : null;
  if (!decision) throw new AppError("VALIDATION_FAILED", "Choose confirm or reject", [{ path: "decision", message: "CONFIRMED or REJECTED" }]);
  const reference = typeof input.reference === "string" ? input.reference.trim().slice(0, 120) : "";
  if (reference.length < 3) throw new AppError("VALIDATION_FAILED", "Record how the supplier answered (phone or Zalo, and when)", [{ path: "reference", message: "Required" }]);
  const note = typeof input.note === "string" ? input.note.trim().slice(0, 300) || null : null;
  return withStoreLock(access.storeId, async (tx) => {
    const o = await loadOrder(tx, access.storeId, orderId);
    const { t } = await storeI18n(access.storeId, tx);
    const action = decision === "CONFIRMED" ? "supplier_confirm" : "supplier_reject";
    nextStatus(o.status as OrderStatus, action);
    const at = new Date();
    try {
      await tx.supplierConfirmation.create({
        data: { storeId: access.storeId, orderId: o.id, revision: o.revision, decision, source: "OWNER_PHONE", actorId: access.userId, note: `${reference}${note ? ` · ${note}` : ""}`, at },
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new AppError("CONFIRMATION_EXISTS", "This order already has a supplier answer for this revision");
      throw err;
    }
    await transition(tx, { id: o.id, storeId: o.storeId, status: o.status as OrderStatus, number: o.number }, action, {
      source: "OWNER_PHONE",
      actorId: access.userId,
      note: `${reference}${note ? ` · ${note}` : ""}`,
      requestId,
      data: decision === "CONFIRMED" ? { supplierConfirmedAt: at, supplierConfirmSource: "OWNER_PHONE" } : { canceledReason: t("orders.supplierDeclinedByOwner") },
    });
    return { decision, source: "OWNER_PHONE" as const, at: at.toISOString() };
  });
}

