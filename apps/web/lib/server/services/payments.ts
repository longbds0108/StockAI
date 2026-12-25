import { PAYMENT_METHODS, paymentState, type PayableOrder, type PaymentEntry } from "@stockai/domain";
import type { Prisma } from "@stockai/db";
import { AppError } from "@stockai/shared";
import { getDb } from "../db";
import { hasPermission, isUuid, type StoreAccess } from "../permissions/access";
import { amountOut, requireAmount } from "../procurement/money";
import { recordAudit } from "./audit";
import { assertEscrowSettled } from "./escrow";
import { addDaysYmd, withStoreLock, ymdOf, type Tx } from "./procurement-common";
import { storeToday } from "./sales";

/**
 * Payments of purchase orders, recorded by hand (spec §6.2, §7 `record-payment`). StockAI never moves money here and
 * never checks a bank or a chain. Entries are append-only; rules and statuses are in packages/domain/src/payments.ts.
 */
type Row = Prisma.OrderPaymentEntryGetPayload<object>;
const toEntry = (r: Row): PaymentEntry => ({ id: r.id, seq: r.seq, kind: r.kind as PaymentEntry["kind"], amountMinor: r.amountMinor, payableMinor: r.payableMinor, dueOn: r.dueOn && ymdOf(r.dueOn), voidsId: r.voidsId });

/** Who may see amounts, references and evidence. Everyone who can read orders sees the status. */
export const seesPayments = (access: StoreAccess) => hasPermission(access, "payment.record") || hasPermission(access, "finance.read");

/** Null in an Arc Testnet demo store: a payment typed by hand must never stand next to on-chain money. */
export function paymentOf(order: PayableOrder & { currency: string }, rows: Row[], store: { mode: string; timezone: string }, access: StoreAccess) {
  if (store.mode === "ARC_TESTNET") return null;
  const s = paymentState(order, rows.map(toEntry), storeToday(store.timezone));
  const visible = seesPayments(access);
  const money = <N extends string>(name: N, minor: bigint) => amountOut(name, visible ? minor : null);
  return {
    status: s.status,
    closeBlock: s.closeBlock,
    dueOn: visible ? s.dueOn : null,
    overdue: visible && s.overdue,
    ...money("payable", s.payableMinor),
    ...money("paid", s.paidMinor),
    ...money("outstanding", s.outstandingMinor),
  };
}

const PAYABLE_STATUSES = ["APPROVED", "SUPPLIER_CONFIRMED", "AWAITING_DELIVERY", "PARTIALLY_RECEIVED", "NEEDS_REVIEW", "RECEIVED", "CLOSED"];
const DAYS_BACK = 366;
const DAYS_AHEAD = 366;

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) || null : null);
const invalid = (path: string, message: string) => new AppError("VALIDATION_FAILED", message, [{ path, message }]);
function requireReason(v: unknown) {
  const note = text(v, 300);
  if (!note || note.length < 3) throw invalid("note", "Give a reason");
  return note;
}
function requireDay(v: unknown, path: string) {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw invalid(path, "Date must be YYYY-MM-DD");
  const d = new Date(`${v}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || ymdOf(d) !== v) throw invalid(path, "Date must be YYYY-MM-DD");
  return v;
}

type NewEntry = Omit<Prisma.OrderPaymentEntryUncheckedCreateInput, "storeId" | "orderId" | "seq" | "currency" | "actorId">;
type Loaded = Prisma.PurchaseOrderGetPayload<{ include: { lines: true; payments: true } }>;

/**
 * One entry at a time per order: the store lock queues writers, and the version the person saw must still be current.
 * A second click, or a second person with an old page, therefore cannot record the same payment again.
 */
async function append(
  access: StoreAccess,
  orderId: string,
  expectedVersion: number,
  action: string,
  requestId: string | undefined,
  build: (o: Loaded, today: string, tx: Tx) => Promise<NewEntry> | NewEntry,
) {
  if (!hasPermission(access, "payment.record")) throw new AppError("FORBIDDEN", "You do not have permission for this action");
  if (!isUuid(orderId)) throw new AppError("NOT_FOUND", "Order not found");
  return withStoreLock(access.storeId, async (tx) => {
    const o = await tx.purchaseOrder.findFirst({ where: { id: orderId, storeId: access.storeId }, include: { lines: true, payments: { orderBy: { seq: "asc" } } } });
    if (!o) throw new AppError("NOT_FOUND", "Order not found");
    const store = await tx.store.findUniqueOrThrow({ where: { id: access.storeId }, select: { mode: true, timezone: true } });
    if (store.mode === "ARC_TESTNET") throw new AppError("FEATURE_DISABLED", "Payments are not recorded by hand in an Arc Testnet demo store");
    const moved = await tx.purchaseOrder.updateMany({ where: { id: o.id, storeId: access.storeId, version: expectedVersion }, data: { version: { increment: 1 } } });
    if (moved.count !== 1) throw new AppError("VERSION_CONFLICT", "The order was changed. Reload and try again.");
    const before = paymentOf(o, o.payments, store, access)!;
    const entry = await build(o, storeToday(store.timezone), tx);
    const row = await tx.orderPaymentEntry.create({
      data: { ...entry, storeId: access.storeId, orderId: o.id, seq: (o.payments.at(-1)?.seq ?? 0) + 1, currency: o.currency, actorId: access.userId },
    });
    const after = paymentOf(o, [...o.payments, row], store, access)!;
    await recordAudit(tx, { storeId: access.storeId, actorId: access.userId, action, resource: "purchase_order", resourceId: o.id, before, after: { ...after, entry: toEntry(row), reference: row.reference, note: row.note }, requestId });
    return { entryId: row.id, orderVersion: o.version + 1, payment: after };
  });
}

/** Records that money was paid outside StockAI. Nothing is transferred and nothing is verified. */
export function recordPayment(access: StoreAccess, orderId: string, expectedVersion: number, input: Record<string, unknown>, requestId?: string) {
  return append(access, orderId, expectedVersion, "payment.record", requestId, async (o, today, tx) => {
    if (!PAYABLE_STATUSES.includes(o.status)) throw new AppError("INVALID_TRANSITION", "A payment can be recorded once the order is approved", { status: o.status });
    if (input.currency !== undefined && input.currency !== o.currency) throw invalid("currency", `This order is in ${o.currency}`);
    const amountMinor = requireAmount(input, "amount");
    if (amountMinor <= 0n) throw invalid("amountMinor", "Enter an amount above zero");
    const paidOn = requireDay(input.paidOn, "paidOn");
    if (paidOn > today) throw invalid("paidOn", "Date is in the future");
    if (paidOn < addDaysYmd(today, -DAYS_BACK)) throw invalid("paidOn", "Date is too old");
    const method = PAYMENT_METHODS.find((m) => m === input.method);
    if (!method) throw invalid("method", `One of ${PAYMENT_METHODS.join(", ")}`);
    const documentId = input.documentId ?? null;
    if (documentId !== null) {
      const doc = isUuid(String(documentId)) ? await tx.document.findFirst({ where: { id: String(documentId), storeId: access.storeId, source: "EVIDENCE" }, select: { id: true } }) : null;
      if (!doc) throw new AppError("NOT_FOUND", "Document not found");
    }
    return { kind: "PAYMENT", amountMinor, paidOn: new Date(`${paidOn}T00:00:00Z`), method, reference: text(input.reference, 80), note: text(input.note, 300), documentId: documentId as string | null };
  });
}

/** Takes back a payment that was recorded by mistake. The wrong row stays, with the reason next to it. */
export function voidPayment(access: StoreAccess, orderId: string, expectedVersion: number, input: Record<string, unknown>, requestId?: string) {
  return append(access, orderId, expectedVersion, "payment.void", requestId, (o) => {
    const wrong = o.payments.find((p) => p.id === input.paymentId && p.kind === "PAYMENT");
    if (!wrong) throw new AppError("NOT_FOUND", "Payment not found");
    if (o.payments.some((p) => p.voidsId === wrong.id)) throw new AppError("ALREADY_CORRECTED", "This payment was already taken back");
    return { kind: "VOID", amountMinor: wrong.amountMinor, voidsId: wrong.id, note: requireReason(input.note) };
  });
}

/** Records that the supplier agreed to be paid later, by a given day. Newer terms replace older ones. */
export function recordCreditTerms(access: StoreAccess, orderId: string, expectedVersion: number, input: Record<string, unknown>, requestId?: string) {
  return append(access, orderId, expectedVersion, "payment.credit_terms", requestId, (o, today) => {
    if (!PAYABLE_STATUSES.includes(o.status)) throw new AppError("INVALID_TRANSITION", "Credit terms can be recorded once the order is approved", { status: o.status });
    const dueOn = requireDay(input.dueOn, "dueOn");
    if (dueOn < today) throw invalid("dueOn", "Date is in the past");
    if (dueOn > addDaysYmd(today, DAYS_AHEAD)) throw invalid("dueOn", "Date is too far ahead");
    return { kind: "CREDIT_TERMS", dueOn: new Date(`${dueOn}T00:00:00Z`), note: requireReason(input.note) };
  });
}

/**
 * A person compared what was paid with what the order came to. Equal: no reason needed. Different: they accept the
 * difference and say why. The totals they saw are sent back, so nobody accepts figures that changed meanwhile.
 */
export function reconcilePayment(access: StoreAccess, orderId: string, expectedVersion: number, input: Record<string, unknown>, requestId?: string) {
  return append(access, orderId, expectedVersion, "payment.reconcile", requestId, (o, today) => {
    // before delivery ends, the amount owed can still change
    if (!["RECEIVED", "NEEDS_REVIEW", "CLOSED", "CANCELED"].includes(o.status)) throw new AppError("INVALID_TRANSITION", "Compare the totals after the goods were received", { status: o.status });
    const s = paymentState(o, o.payments.map(toEntry), today);
    if (requireAmount(input, "paid") !== s.paidMinor || requireAmount(input, "payable") !== s.payableMinor) throw new AppError("VERSION_CONFLICT", "The totals changed. Reload and compare again.");
    if (s.status === "RECONCILED_MANUAL") throw new AppError("CONFLICT", "Already compared");
    const equal = s.paidMinor === s.payableMinor;
    return { kind: "RECONCILED", amountMinor: s.paidMinor, payableMinor: s.payableMinor, note: equal ? text(input.note, 300) : requireReason(input.note) };
  });
}

/** Closing needs the goods side (state machine) and the payment side: paid, compared, or valid credit terms (spec §6.2). */
export async function assertSettledForClose(tx: Tx, access: StoreAccess, o: PayableOrder & { id: string; lines: { qtyReceived: number }[] }) {
  const store = await tx.store.findUniqueOrThrow({ where: { id: access.storeId }, select: { mode: true, timezone: true } });
  if (store.mode === "ARC_TESTNET") return assertEscrowSettled(tx, access.storeId, o);
  const rows = await tx.orderPaymentEntry.findMany({ where: { storeId: access.storeId, orderId: o.id } });
  // closing puts what is missing down as short: judge the amount the closed order will come to
  const s = paymentState({ ...o, status: "CLOSED" }, rows.map(toEntry), storeToday(store.timezone));
  if (s.closeBlock) throw new AppError("ORDER_NOT_SETTLED", "Record the payment or credit terms before closing this order", { reason: s.closeBlock });
}

/** Entries for the order page, newest last. */
export function paymentEntriesOut(rows: Row[], names: Map<string, string>) {
  const voided = new Set(rows.map((r) => r.voidsId));
  return [...rows].sort((a, b) => a.seq - b.seq).map((r) => ({
    id: r.id,
    kind: r.kind as PaymentEntry["kind"],
    ...amountOut("amount", r.amountMinor),
    ...amountOut("payable", r.payableMinor),
    paidOn: r.paidOn && ymdOf(r.paidOn),
    dueOn: r.dueOn && ymdOf(r.dueOn),
    method: r.method,
    reference: r.reference,
    note: r.note,
    documentId: r.documentId,
    voided: voided.has(r.id),
    recordedBy: names.get(r.actorId) ?? null,
    at: r.createdAt.toISOString(),
  }));
}

/** Payments of the store that people recorded by hand, newest first. A row taken back is marked, never hidden. */
export async function listPayments(access: StoreAccess) {
  if (!seesPayments(access)) throw new AppError("FORBIDDEN", "You do not have permission for this action");
  const rows = await getDb().orderPaymentEntry.findMany({ where: { storeId: access.storeId, kind: { in: ["PAYMENT", "VOID"] } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 200, include: { order: { select: { number: true } } } });
  const voided = new Set(rows.map((r) => r.voidsId));
  return rows.filter((r) => r.kind === "PAYMENT").map((r) => ({ id: r.id, orderId: r.orderId, orderNumber: r.order.number, currency: r.currency, amountMinor: r.amountMinor!.toString(), paidOn: r.paidOn && ymdOf(r.paidOn), method: r.method, reference: r.reference, voided: voided.has(r.id) }));
}
