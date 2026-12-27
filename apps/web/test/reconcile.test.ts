import { drainReconcileJobs, RECONCILE_JOB, runOneReconcileJob, scheduleReconcile, stockDifferences } from "@stockai/db";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "@/lib/server/db";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import * as inv from "@/lib/server/services/inventory";
import { makeProduct, makeStore } from "./factories";

/** The daily check of stock against the ledger (spec 3.1.5), on the real database. */
const db = getDb();
const jobs = (storeId: string) => db.outboxJob.findMany({ where: { storeId, type: RECONCILE_JOB }, orderBy: { createdAt: "asc" } });
const findings = (storeId: string) => db.stockMismatch.findMany({ where: { storeId }, orderBy: { detectedAt: "asc" } });

async function shop(name = "Stock check") {
  const { store, owner } = await makeStore(name);
  const product = await makeProduct(owner, store.id, { packSize: 1 });
  const access = await requireStoreAccess(owner, store.id, "inventory.correct");
  await inv.recordMovement(access, { productId: product.id, type: "OPENING", qty: 100 } as never);
  /** what no code path does: change the cached figure without a ledger line */
  const damage = (onHand: number) => db.$executeRaw`UPDATE inventory_balances SET on_hand = ${onHand} WHERE product_id = ${product.id}::uuid`;
  const again = () => db.outboxJob.updateMany({ where: { storeId: store.id, type: RECONCILE_JOB }, data: { status: "PENDING", attempts: 0, lockedAt: null, dueAt: new Date(0) } });
  const actions = async () => (await db.auditEvent.findMany({ where: { storeId: store.id, action: { startsWith: "inventory.mismatch" } }, orderBy: [{ at: "asc" }, { id: "asc" }] })).map((e) => e.action);
  return { store, owner, product, access, damage, again, actions };
}

// jobs of stores made by other tests would be drained here too
beforeEach(async () => {
  await db.outboxJob.updateMany({ where: { type: RECONCILE_JOB, status: { in: ["PENDING", "RUNNING"] } }, data: { status: "DONE" } });
});

describe("scheduling", () => {
  it("one job per store and local day, however often and by however many workers it is asked for", async () => {
    const s = await shop();
    await Promise.all(Array.from({ length: 5 }, () => scheduleReconcile(db)));
    const j = await jobs(s.store.id);
    expect(j).toHaveLength(1);
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
    expect(j[0]!.dedupeKey).toBe(`reconcile:${s.store.id}:${today}`);
  });
});

describe("what the check finds", () => {
  it("equal figures: no finding, no alarm, and the time of the check is known", async () => {
    const s = await shop();
    await scheduleReconcile(db);
    await drainReconcileJobs({ db }, 200);
    expect(await findings(s.store.id)).toEqual([]);
    expect(await s.actions()).toEqual([]);
    expect(await inv.getStockCheck(s.access)).toMatchObject({ open: [], lastCheckedAt: expect.any(String) });
  });

  it("a difference is reported once, repaired by nobody, and closed when it is gone", async () => {
    const s = await shop();
    const other = await shop("Neighbour");
    const ledger = await db.inventoryMovement.findMany({ where: { storeId: s.store.id } });
    await s.damage(93);
    await scheduleReconcile(db);
    await drainReconcileJobs({ db }, 200);
    expect(await inv.getStockCheck(s.access)).toMatchObject({ open: [{ productId: s.product.id, onHand: "93", ledgerSum: "100" }] });
    // nothing was repaired and no history changed
    expect((await inv.getInventoryItem(s.access, s.product.id)).onHand).toBe(93);
    expect(await db.inventoryMovement.findMany({ where: { storeId: s.store.id } })).toEqual(ledger);
    // the neighbour sees nothing of it
    expect(await inv.getStockCheck(other.access)).toMatchObject({ open: [] });
    expect(await findings(other.store.id)).toEqual([]);

    await s.again();
    await drainReconcileJobs({ db }, 200);
    expect(await findings(s.store.id)).toHaveLength(1);
    expect(await s.actions()).toEqual(["inventory.mismatch_found"]);

    await s.damage(100);
    await s.again();
    await drainReconcileJobs({ db }, 200);
    expect((await findings(s.store.id))[0]!.resolvedAt).not.toBeNull();
    expect(await s.actions()).toEqual(["inventory.mismatch_found", "inventory.mismatch_cleared"]);
    expect((await inv.getStockCheck(s.access)).open).toEqual([]);
  });

  it("a ledger without any stock figure is a difference too", async () => {
    const s = await shop();
    await db.$executeRaw`DELETE FROM inventory_balances WHERE product_id = ${s.product.id}::uuid`;
    expect(await stockDifferences(db, s.store.id)).toEqual([{ product_id: s.product.id, on_hand: 0n, ledger_sum: 100n }]);
  });

  it("no false alarm while people sell and receive at the same time", async () => {
    const s = await shop();
    let busy = true;
    const work = (async () => {
      for (let i = 0; i < 60; i++) await inv.recordMovement(s.access, { productId: s.product.id, type: i % 2 ? "SALE" : "RECEIPT", qty: 1 + (i % 3) } as never);
      busy = false;
    })();
    let checks = 0;
    while (busy) {
      expect(await stockDifferences(db, s.store.id)).toEqual([]);
      checks += 1;
    }
    await work;
    expect(checks).toBeGreaterThan(5);
  });
});

describe("workers that fail, die or overlap", () => {
  it("two workers: each job is done once", async () => {
    const shops = [await shop("A"), await shop("B"), await shop("C")];
    for (const s of shops) await s.damage(1);
    await scheduleReconcile(db);
    const [x, y] = await Promise.all([drainReconcileJobs({ db }, 200), drainReconcileJobs({ db }, 200)]);
    expect([...x, ...y].every((r) => r === "done")).toBe(true);
    for (const s of shops) {
      expect(await findings(s.store.id)).toHaveLength(1);
      expect(await s.actions()).toHaveLength(1);
      expect((await jobs(s.store.id))[0]).toMatchObject({ status: "DONE", attempts: 1 });
    }
  });

  it("a worker that died is replaced after the stale window; the late one writes nothing", async () => {
    const s = await shop();
    await s.damage(50);
    await scheduleReconcile(db);
    await db.outboxJob.updateMany({ where: { type: RECONCILE_JOB, status: "PENDING", storeId: { not: s.store.id } }, data: { status: "DONE" } });
    let second: string | undefined;
    const first = await runOneReconcileJob({
      db,
      beforeCheck: async () => {
        // this worker hangs; its claim goes stale and another one takes the job
        expect(await runOneReconcileJob({ db })).toBe("idle");
        await db.$executeRaw`UPDATE outbox_jobs SET locked_at = now() - interval '11 minutes' WHERE store_id = ${s.store.id}::uuid AND type = ${RECONCILE_JOB}`;
        second = await runOneReconcileJob({ db });
      },
    });
    expect([first, second]).toEqual(["skipped", "done"]);
    expect(await findings(s.store.id)).toHaveLength(1);
    expect(await s.actions()).toHaveLength(1);
  });

  it("a failing check is tried again later and gives up after three tries, leaving no half result", async () => {
    const s = await shop();
    await s.damage(50);
    await scheduleReconcile(db);
    await db.outboxJob.updateMany({ where: { type: RECONCILE_JOB, status: "PENDING", storeId: { not: s.store.id } }, data: { status: "DONE" } });
    const log = vi.fn();
    const beforeCheck = async () => {
      throw new Error("database went away");
    };
    const due = () => db.outboxJob.updateMany({ where: { storeId: s.store.id, type: RECONCILE_JOB }, data: { dueAt: new Date(0) } });
    expect(await runOneReconcileJob({ db, log, beforeCheck })).toBe("retry");
    expect(await runOneReconcileJob({ db, log, beforeCheck })).toBe("idle"); // waits before the next try
    await due();
    expect(await runOneReconcileJob({ db, log, beforeCheck })).toBe("retry");
    await due();
    expect(await runOneReconcileJob({ db, log, beforeCheck })).toBe("failed");
    expect((await jobs(s.store.id))[0]).toMatchObject({ status: "FAILED", lastError: "CHECK_FAILED" });
    expect(await findings(s.store.id)).toEqual([]);
  });

  it("a job whose tries were all used by crashes is marked failed instead of waiting for ever", async () => {
    const s = await shop();
    await scheduleReconcile(db);
    await db.$executeRaw`UPDATE outbox_jobs SET status = 'RUNNING', attempts = max_attempts, locked_at = now() - interval '11 minutes' WHERE store_id = ${s.store.id}::uuid AND type = ${RECONCILE_JOB}`;
    await scheduleReconcile(db);
    expect((await jobs(s.store.id))[0]).toMatchObject({ status: "FAILED", lastError: "ATTEMPTS_EXHAUSTED" });
  });
});
