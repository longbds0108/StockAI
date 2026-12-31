import type { Db, Prisma } from "@stockai/db";
import { safeErrorMessage } from "@stockai/shared";
import { createHash } from "node:crypto";
import type { Address, Hex } from "viem";
import { buildCalls, type Call, type VaultAction } from "./calls";
import { EARLIER_FACTORIES } from "./constants";
import { assertChain, checkVault, readCanFund, readOrder, type ChainClient } from "./client";
import { FUND_JOB, settleOperation, syncVault, UNSEEN_AFTER_MS } from "./db";

/**
 * Funding an order the owner has authorized (ADR-006, M5). Used by the payment worker only; the web app must not
 * import this file. The executor can do one thing: call fundOrder(id) on a vault that StockAI knows and that names
 * this executor. Amount and supplier are not its choice: the contract takes them from the owner's authorization.
 */
export interface Executor {
  readonly address: Address;
  /** Same `key`, same transaction: a repeat after a crash returns the first one. */
  submit(call: Call, key: string): Promise<{ providerId: string }>;
  lookup(providerId: string): Promise<{ state: string; txHash: Hex | null; ended: boolean; error: string | null }>;
}
/** The provider has refused this request for good; anything else thrown by `submit` means "unknown, ask again". */
export class ExecutorRefused extends Error {}

const MAX_ATTEMPTS = 3;
const STALE_MS = 2 * 60_000;
const SOON_MS = 3_000;
/** limits free up over time and money may be deposited: look again until the authorization expires */
const WAIT_REASONS: Record<string, number> = { DailyCapExceeded: 10 * 60_000, PeriodCapExceeded: 60 * 60_000, LockedCapExceeded: 60_000, InsufficientAvailable: 60_000, InvalidState: 10_000 };

export type FundDeps = { db: Db; client: ChainClient; factory: Address; /** for tests; else the list in constants.ts */ earlierFactories?: readonly string[]; executor: Executor; log: (msg: string, meta?: Record<string, unknown>) => void };
type Step = { result: "done" } | { result: "wait"; ms: number; reason: string } | { result: "failed"; reason: string };
const wait = (ms: number, reason: string): Step => ({ result: "wait", ms, reason });
const failed = (reason: string): Step => ({ result: "failed", reason });

const termQuery = { include: { vault: true, supplierWallet: { select: { address: true } }, operations: { where: { kind: "FUND_ORDER" }, orderBy: { attempt: "desc" as const } } } } satisfies Prisma.EscrowTermDefaultArgs;

/** One step. It can be repeated at any moment: what is already on the chain or at the provider is found again, never sent twice. */
export async function fundStep(d: FundDeps, termId: string): Promise<Step> {
  const term = await d.db.escrowTerm.findUnique({ where: { id: termId }, ...termQuery });
  if (!term) return failed("UNKNOWN_ORDER");
  await assertChain(d.client);
  const vault = term.vault.address as Address;
  const id = term.chainOrderId as Hex;
  const supplier = term.supplierWallet.address;
  const action: VaultAction = { kind: "FUND_ORDER", id, supplier, amount: term.paymentAmountUnits.toString() };
  const latest = term.operations[0];

  if (latest?.state === "SUBMITTED") return follow(d, latest, term.vaultId);
  if (latest?.state === "NEEDS_REVIEW") return failed("NEEDS_REVIEW");
  if (latest?.state === "CONFIRMED") {
    await syncVault(d.db, d.client, term.vaultId);
    return { result: "done" };
  }
  // the request may have reached the provider before a crash: ask with the same key, and only then look at anything else
  if (latest?.state === "SIGNING" || latest?.state === "CREATED") return submit(d, latest, action, vault, term.vault.factory as Address);

  const order = await readOrder(d.client, vault, id);
  if (order.state !== "Authorized") {
    await syncVault(d.db, d.client, term.vaultId);
    return order.state === "None" ? wait(10_000, "NOT_AUTHORIZED_YET") : { result: "done" }; // funded or revoked meanwhile
  }
  if (order.amount !== term.paymentAmountUnits || order.supplier !== supplier.toLowerCase() || order.termsHash.toLowerCase() !== term.termsHash) return failed("TERMS_MISMATCH");
  // a vault stays with the factory that made it, and only factories of StockAI count
  const factory = term.vault.factory as Address;
  if (![d.factory.toLowerCase(), ...(d.earlierFactories ?? EARLIER_FACTORIES)].includes(factory.toLowerCase())) return failed("NOT_FROM_FACTORY");
  const wrong = await checkVault(d.client, factory, vault, { owner: term.vault.owner, executor: d.executor.address, resolver: term.vault.resolver });
  if (wrong.length > 0) return failed(wrong.join(","));
  if (term.operations.filter((o) => o.state === "FAILED").length >= MAX_ATTEMPTS) return failed(latest?.lastError ?? "TOO_MANY_ATTEMPTS");
  const can = await readCanFund(d.client, vault, id);
  if (!can.ok) return WAIT_REASONS[can.reason!] ? wait(WAIT_REASONS[can.reason!]!, can.reason!) : failed(can.reason!);

  const calls = buildCalls({ vault, factory }, action);
  // written down before the provider hears of it; the row's id is the provider's idempotency key
  const op = await d.db.$transaction(async (tx) => {
    const row = await tx.chainOperation.create({
      data: {
        storeId: term.storeId, vaultId: term.vaultId, orderId: term.orderId, termId: term.id, kind: "FUND_ORDER", signer: "EXECUTOR", signerAddress: d.executor.address.toLowerCase(), calls, summary: { action },
        payloadHash: createHash("sha256").update(JSON.stringify(calls)).digest("hex"), state: "SIGNING", attempt: (latest?.attempt ?? 0) + 1, createdBy: term.createdBy,
      },
    });
    // createMany, not create: this role may not read the audit log, and create asks for the row back
    await tx.auditEvent.createMany({ data: { storeId: term.storeId, actorType: "SYSTEM", action: "chain.fund_requested", resource: "chain_operation", resourceId: row.id, afterHash: row.payloadHash } });
    return row;
  });
  return submit(d, op, action, vault, factory);
}

type Op = { id: string; state: string; circleTxId: string | null; txHash: string | null; submittedAt: Date | null; storeId: string };

async function submit(d: FundDeps, op: Op, action: VaultAction, vault: Address, factory: Address): Promise<Step> {
  const [call] = buildCalls({ vault, factory }, action);
  try {
    const { providerId } = await d.executor.submit(call!, op.id);
    await d.db.chainOperation.updateMany({ where: { id: op.id, state: "SIGNING" }, data: { state: "SUBMITTED", circleTxId: providerId, submittedAt: new Date() } });
    d.log("fund.submitted", { operation: op.id });
    return wait(SOON_MS, "SUBMITTED");
  } catch (e) {
    if (!(e instanceof ExecutorRefused)) throw e; // no answer: the operation stays open and the same key is used next time
    await d.db.chainOperation.updateMany({ where: { id: op.id, state: "SIGNING" }, data: { state: "FAILED", lastError: e.message.slice(0, 200), settledAt: new Date() } });
    return wait(60_000, "REFUSED_BY_PROVIDER");
  }
}

async function follow(d: FundDeps, op: Op, vaultId: string): Promise<Step> {
  let row = op;
  if (!row.txHash) {
    const p = await d.executor.lookup(op.circleTxId!);
    row = await d.db.chainOperation.update({ where: { id: op.id }, data: { providerState: p.state, ...(p.txHash ? { txHash: p.txHash.toLowerCase() } : {}) } });
    if (!p.txHash) {
      if (p.ended) {
        // never reached the chain
        await d.db.chainOperation.updateMany({ where: { id: op.id, state: "SUBMITTED" }, data: { state: "FAILED", lastError: (p.error ?? p.state).slice(0, 200), settledAt: new Date() } });
        return wait(30_000, p.error ?? p.state);
      }
      if (Date.now() - (op.submittedAt?.getTime() ?? 0) > UNSEEN_AFTER_MS) {
        await d.db.chainOperation.updateMany({ where: { id: op.id, state: "SUBMITTED" }, data: { state: "NEEDS_REVIEW", lastError: "PROVIDER_STUCK" } });
        return failed("PROVIDER_STUCK");
      }
      return wait(SOON_MS, p.state);
    }
  }
  // the provider's "complete" is not the proof: the receipt, the event and the order's state are
  const settled = await settleOperation(d.db, d.client, op.id, d.factory);
  if (settled.state === "CONFIRMED") {
    await syncVault(d.db, d.client, vaultId);
    return { result: "done" };
  }
  if (settled.state === "SUBMITTED") return wait(SOON_MS, "WAITING_FOR_RECEIPT");
  return settled.state === "FAILED" ? wait(30_000, settled.lastError ?? "FAILED") : failed(settled.lastError ?? settled.state);
}

/**
 * Takes one funding job from the outbox. Returns false when nothing is due.
 * The count of tries stops at its maximum: money is never given up on, and one job must not block the others.
 */
export async function drainFundJob(d: FundDeps): Promise<boolean> {
  const rows = await d.db.$queryRaw<{ id: string; aggregate_id: string; attempts: number; max_attempts: number }[]>`
    UPDATE outbox_jobs SET status = 'RUNNING', attempts = LEAST(attempts + 1, max_attempts), locked_at = now(), updated_at = now()
     WHERE id = (
       SELECT id FROM outbox_jobs
        WHERE type = ${FUND_JOB} AND ((status = 'PENDING' AND due_at <= now()) OR (status = 'RUNNING' AND locked_at < now() - (${STALE_MS} * interval '1 millisecond')))
        ORDER BY due_at FOR UPDATE SKIP LOCKED LIMIT 1)
    RETURNING id, aggregate_id, attempts, max_attempts`;
  const job = rows[0];
  if (!job) return false;
  let step: Step;
  try {
    step = await fundStep(d, job.aggregate_id);
  } catch (e) {
    // no answer from the RPC, the provider or the database: never give up on money because of that
    d.log("fund.retry", { job: job.id, detail: safeErrorMessage(e, 200) });
    step = wait(Math.min(5_000 * 2 ** Math.min(job.attempts - 1, 6), 300_000), "NO_ANSWER");
  }
  const again = step.result === "wait" ? step : null;
  await d.db.outboxJob.updateMany({
    where: { id: job.id, status: "RUNNING" },
    data: { status: step.result === "done" ? "DONE" : again ? "PENDING" : "FAILED", lockedAt: null, lastError: step.result === "done" ? null : step.reason, ...(again ? { dueAt: new Date(Date.now() + again.ms), ...(again.reason === "NO_ANSWER" ? {} : { attempts: 0 }) } : {}) },
  });
  if (!again) d.log(step.result === "done" ? "fund.done" : "fund.failed", { job: job.id, ...(step.result === "failed" ? { reason: step.reason } : {}) });
  return true;
}
