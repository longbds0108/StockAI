import type { EscrowState } from "@stockai/chain/states";
import type { OrderStatus } from "./state";

/**
 * What an order is waiting for, whose turn it is, and how far it has come. Reads the two state machines (orders:
 * state.ts; money: ADR-006) and changes neither: a task is only a signpost to an action that the server and the
 * contract check again. The order page and the dashboard both use it, so they cannot disagree.
 */
export type Who = "STORE" | "OWNER" | "SUPPLIER" | "SYSTEM" | "RESOLVER";
export const TASK_WHO = {
  SUBMIT: "STORE", APPROVE: "OWNER", REVISE: "STORE", SEND_LINK: "STORE", WAIT_SUPPLIER: "SUPPLIER",
  SECURE: "OWNER", SECURE_AGAIN: "OWNER", PAY_OFF: "SYSTEM", WAIT_SECURE: "SYSTEM", WAIT_ACCEPT: "SUPPLIER", WAIT_SHIP: "SUPPLIER", TAKE_BACK: "OWNER",
  RECEIVE: "STORE", RECEIVE_REST: "STORE", RELEASE: "OWNER", ESCALATE: "OWNER",
  ASK_DECISION: "OWNER", WAIT_DECISION: "RESOLVER", CLOSE_DISPUTE: "OWNER",
  RECORD_PAYMENT: "OWNER", REVIEW: "OWNER", COMPLETE: "OWNER", DONE: null, ENDED: null,
} as const satisfies Record<string, Who | null>;
export type Task = keyof typeof TASK_WHO;

export type GuideInput = {
  status: OrderStatus;
  /** paid through the vault; elsewhere payments are written down by hand */
  arc: boolean;
  configured: boolean;
  linkSent: boolean;
  changeRequested: boolean;
  hasReceipts: boolean;
  /** units are still to come */
  open: boolean;
  escrow: EscrowState | null;
  /** an authorization was sent and the chain has not answered for good */
  live: boolean;
  confirmBy: number | null;
  shipBy: number | null;
  inspectBy: number | null;
  disputeOpen: boolean;
  /** only without a vault: the order may be closed as far as its payment goes */
  paymentSettled: boolean;
  now: number;
};

const over = (at: number | null, now: number) => at !== null && at <= now;

export function nextTask(g: GuideInput): Task {
  switch (g.status) {
    case "DRAFT": return "SUBMIT";
    case "PENDING_APPROVAL": return "APPROVE";
    case "REJECTED":
    case "CANCELED": return g.disputeOpen ? "CLOSE_DISPUTE" : "ENDED";
    case "APPROVED": return g.changeRequested ? "REVISE" : g.linkSent ? "WAIT_SUPPLIER" : "SEND_LINK";
  }
  if (g.arc) {
    switch (g.escrow) {
      case "Authorized": return "WAIT_SECURE";
      case "Funded": return over(g.confirmBy, g.now) ? "TAKE_BACK" : "WAIT_ACCEPT";
      case "Confirmed":
        // past the deadline the money can simply come back; the contract no longer takes a dispute then
        if (over(g.shipBy, g.now)) return "TAKE_BACK";
        return g.disputeOpen ? "ASK_DECISION" : "WAIT_SHIP";
      case "Shipped":
        if (over(g.inspectBy, g.now)) return "ESCALATE";
        if (g.disputeOpen) return "ASK_DECISION";
        return g.hasReceipts ? "RELEASE" : "RECEIVE";
      case "Disputed": return "WAIT_DECISION";
      case "Settled":
      case "PartiallySettled": break;
      default: // no attempt yet, or the last one ended with the money back in the vault
        if (g.live) return "WAIT_SECURE";
        if (g.disputeOpen) return "CLOSE_DISPUTE";
        if (g.status === "CLOSED") return "DONE";
        if (!g.configured) return "PAY_OFF";
        return g.escrow === "Refunded" ? "SECURE_AGAIN" : "SECURE";
    }
  }
  if (g.disputeOpen) return "CLOSE_DISPUTE";
  if (g.status === "CLOSED") return "DONE";
  if (g.status === "NEEDS_REVIEW") return "REVIEW";
  if (g.status === "RECEIVED") return g.arc || g.paymentSettled ? "COMPLETE" : "RECORD_PAYMENT";
  return g.hasReceipts ? "RECEIVE_REST" : "RECEIVE";
}

export const STAGES = ["CREATED", "APPROVED", "CONFIRMED", "SECURED", "DELIVERY", "RECEIVED", "PAID", "COMPLETED"] as const;
export type Stage = (typeof STAGES)[number];

const AFTER_CONFIRM: readonly OrderStatus[] = ["SUPPLIER_CONFIRMED", "AWAITING_DELIVERY", "PARTIALLY_RECEIVED", "NEEDS_REVIEW", "RECEIVED", "CLOSED"];
const SECURED: readonly (EscrowState | null)[] = ["Funded", "Confirmed", "Shipped", "Disputed", "Settled", "PartiallySettled"];

/**
 * The stages that really happened. Nothing is ticked because a later one is: goods can be counted in before the money
 * is secured, and the line must then say so.
 */
export function stagesDone(g: GuideInput, seen: { approved: boolean; shipped: boolean; /** something was written down by hand */ paid: boolean }): Record<Stage, boolean> {
  const paid = g.arc ? g.escrow === "Settled" || g.escrow === "PartiallySettled" : seen.paid;
  return {
    CREATED: true,
    APPROVED: seen.approved,
    CONFIRMED: AFTER_CONFIRM.includes(g.status),
    SECURED: g.arc && SECURED.includes(g.escrow),
    DELIVERY: seen.shipped || g.hasReceipts || g.status === "AWAITING_DELIVERY",
    RECEIVED: g.hasReceipts && !g.open,
    PAID: paid,
    COMPLETED: g.status === "CLOSED",
  };
}
export const stagesOf = (arc: boolean): Stage[] => STAGES.filter((s) => arc || s !== "SECURED");
