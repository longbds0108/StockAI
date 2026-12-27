import type { EscrowState } from "@stockai/chain/states";
import { latestDoneRun } from "@stockai/forecast/db";
import { chainConfig } from "../chain/config";
import { getDb } from "../db";
import { hasPermission, type StoreAccess } from "../permissions/access";
import { nextTask, TASK_WHO, type GuideInput, type Task, type Who } from "../procurement/guide";
import type { OrderStatus } from "../procurement/state";
import { termIsLive } from "./escrow";
import type { getOrder } from "./orders";
import { paymentOf } from "./payments";
import { storeToday } from "./sales";

/** What the store should do now, from its real records. Reads only; every action is checked again where it is done. */
type OrderDto = Awaited<ReturnType<typeof getOrder>>;
const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) : null);

/** The order page's view of the guide. */
export function guideOf(o: OrderDto, now: number): GuideInput {
  const last = o.confirmations.at(-1);
  const e = o.escrow;
  return {
    status: o.status,
    arc: e !== null,
    configured: e?.configured ?? false,
    linkSent: o.links.some((l) => l.active),
    changeRequested: last?.decision === "CHANGE_REQUESTED" && last.revision === o.revision,
    hasReceipts: o.receipts.length > 0,
    open: o.lines.some((l) => l.qtyOpen > 0),
    escrow: (e?.state?.name ?? null) as EscrowState | null,
    live: e?.live ?? false,
    confirmBy: ms(e?.terms?.confirmationDeadline),
    shipBy: ms(e?.terms?.shippingDeadline),
    inspectBy: ms(e?.terms?.inspectionDeadline),
    disputeOpen: o.disputes.some((d) => d.status === "OPEN"),
    paymentSettled: o.payment ? o.payment.closeBlock === null : false,
    now,
  };
}

/** Who may do a task here; a person is never sent to a button they do not have. */
export function mayDo(access: StoreAccess, task: Task, arc: boolean): boolean {
  const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(access, p);
  switch (task) {
    case "SUBMIT": return can("order.submit");
    case "REVISE": return can("order.create") && can("order.cancel");
    case "SEND_LINK": return can("order.supplierLink");
    case "RECEIVE":
    case "RECEIVE_REST": return can("order.receive");
    case "RECORD_PAYMENT": return can("payment.record");
    case "REVIEW":
    case "COMPLETE": return can("order.cancel");
    case "APPROVE":
    case "CLOSE_DISPUTE": return can("order.approve");
    default: return TASK_WHO[task] === "OWNER" && arc && can("treasury.manage");
  }
}

const URGENT: Partial<Record<Task, number>> = {
  ESCALATE: 0, TAKE_BACK: 0, ASK_DECISION: 0, RELEASE: 1, APPROVE: 2, REVISE: 2, RECEIVE: 3, SECURE: 3, SECURE_AGAIN: 3, SEND_LINK: 4, REVIEW: 4, CLOSE_DISPUTE: 4, RECORD_PAYMENT: 5, COMPLETE: 6, RECEIVE_REST: 6, SUBMIT: 6,
};

export type OrderTodo = { task: Task; who: Who | null; orderId: string; number: string; supplierName: string; totalMinor: string; currency: string; urgent: boolean };

/** Every open order with its next task: first what this person can do, then what others have to do. */
export async function orderTodos(access: StoreAccess): Promise<{ mine: OrderTodo[]; waiting: OrderTodo[] }> {
  if (!hasPermission(access, "order.read")) return { mine: [], waiting: [] };
  const rows = await getDb().purchaseOrder.findMany({
    where: { storeId: access.storeId, OR: [{ status: { notIn: ["CLOSED", "CANCELED", "REJECTED"] } }, { disputed: true }] },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: 100,
    include: {
      supplier: { select: { name: true } },
      store: { select: { mode: true, timezone: true } },
      lines: true,
      payments: true,
      links: { where: { revokedAt: null, usedAt: null, expiresAt: { gt: new Date() } }, select: { revision: true } },
      changeRequests: { orderBy: { at: "desc" }, take: 1, select: { revision: true, at: true } },
      confirmations: { orderBy: { at: "desc" }, take: 1, select: { at: true } },
      disputes: { where: { status: "OPEN" }, select: { id: true } },
      escrowTerms: { orderBy: [{ orderRevision: "desc" }, { attempt: "desc" }], take: 1, include: { escrowOrder: true, supplierWallet: true, operations: true } },
      _count: { select: { receipts: true } },
    },
  });
  const now = Date.now();
  const configured = chainConfig() !== null;
  const mine: (OrderTodo & { rank: number })[] = [];
  const waiting: OrderTodo[] = [];
  for (const o of rows) {
    const term = o.escrowTerms[0] ?? null;
    const arc = o.store.mode === "ARC_TESTNET";
    const wish = o.changeRequests[0];
    const task = nextTask({
      status: o.status as OrderStatus,
      arc,
      configured,
      linkSent: o.links.some((l) => l.revision === o.revision),
      changeRequested: wish !== undefined && wish.revision === o.revision && !(o.confirmations[0] && o.confirmations[0].at > wish.at),
      hasReceipts: o._count.receipts > 0,
      open: o.lines.some((l) => l.qtyOrdered - l.qtyReceived - l.qtyShort > 0),
      escrow: (term?.escrowOrder?.state ?? null) as EscrowState | null,
      live: termIsLive(term),
      confirmBy: term?.confirmationDeadline.getTime() ?? null,
      shipBy: term?.shippingDeadline.getTime() ?? null,
      inspectBy: term?.inspectionDeadline.getTime() ?? null,
      disputeOpen: o.disputes.length > 0,
      paymentSettled: paymentOf(o, o.payments, o.store, access)?.closeBlock === null,
      now,
    });
    const todo: OrderTodo = { task, who: TASK_WHO[task], orderId: o.id, number: o.number, supplierName: o.supplier.name, totalMinor: o.totalMinor.toString(), currency: o.currency, urgent: URGENT[task] === 0 };
    // goods that nobody said are on the way are something to wait for, until the day they were expected
    const early = task === "RECEIVE" && term?.escrowOrder?.state !== "Shipped" && o.status === "SUPPLIER_CONFIRMED" && o.expectedDeliveryDate.toISOString().slice(0, 10) > storeToday(o.store.timezone);
    if (URGENT[task] !== undefined && !early && mayDo(access, task, arc)) mine.push({ ...todo, rank: URGENT[task]! });
    else if (task !== "DONE" && task !== "ENDED") waiting.push(early ? { ...todo, who: "SUPPLIER" } : todo);
  }
  mine.sort((a, b) => a.rank - b.rank);
  return { mine, waiting };
}

/** Counts behind the other cards of "Your next actions". Null: this person may not see it, or nothing is known yet. */
export async function storeTodos(access: StoreAccess) {
  const db = getDb();
  const where = { storeId: access.storeId };
  const [stock] = await db.$queryRaw<{ out: number; low: number; unknown: number }[]>`
    SELECT COUNT(*) FILTER (WHERE b.on_hand <= 0)::int AS out,
           COUNT(*) FILTER (WHERE b.on_hand > 0 AND b.on_hand <= p.safety_stock)::int AS low,
           COUNT(*) FILTER (WHERE b.product_id IS NULL)::int AS unknown
      FROM products p LEFT JOIN inventory_balances b ON b.product_id = p.id AND b.store_id = p.store_id
     WHERE p.store_id = ${access.storeId}::uuid AND p.active`;
  const run = hasPermission(access, "forecast.read") ? await latestDoneRun(db, access.storeId) : null;
  const [reorder] = run
    ? await db.$queryRaw<{ n: number; names: string[] | null }[]>`
        SELECT COUNT(*)::int AS n, (array_agg(p.name ORDER BY fr.days_of_supply ASC NULLS LAST, p.name))[1:3] AS names
          FROM forecast_results fr JOIN products p ON p.id = fr.product_id AND p.store_id = fr.store_id AND p.active
         WHERE fr.store_id = ${access.storeId}::uuid AND fr.run_id = ${run.id}::uuid AND fr.replenishment ->> 'orderRecommended' = 'true'`
    : [];
  const treasury = hasPermission(access, "treasury.read");
  const [invoices, unclear, vault] = await Promise.all([
    hasPermission(access, "document.upload") ? db.document.count({ where: { ...where, status: "NEEDS_REVIEW" } }) : 0,
    treasury ? db.chainOperation.count({ where: { ...where, state: "NEEDS_REVIEW" } }) : 0,
    treasury ? db.chainVault.findUnique({ where, select: { state: true } }) : null,
  ]);
  return {
    out: stock?.out ?? 0, low: stock?.low ?? 0, unknown: stock?.unknown ?? 0,
    reorder: reorder ? { n: reorder.n, names: reorder.names ?? [] } : null,
    invoices, unclearPayments: unclear, frozen: (vault?.state as { frozen?: boolean } | null)?.frozen ?? false,
  };
}
