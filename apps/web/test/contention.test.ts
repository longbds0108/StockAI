import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { getDb } from "@/lib/server/db";
import { requireStoreAccess, type StoreAccess } from "@/lib/server/permissions/access";
import { createOrder, getOrder, submitOrder, approveOrder } from "@/lib/server/services/orders";
import { createQuote, confirmQuote, getQuote } from "@/lib/server/services/quotes";
import { createSupplier } from "@/lib/server/services/suppliers";
import { receiveGoods } from "@/lib/server/services/receipts";
import { recordDailySales } from "@/lib/server/services/sales";
import { recordOwnerAnswer } from "@/lib/server/services/supplier-links";
import { makeStore, makeProduct } from "./factories";

/**
 * Measured contention experiment for the P2028 investigation (M3 hardening, section 6).
 * It is NOT a pass/fail gate: it runs only when STOCKAI_CONTENTION=1 and writes the measurements to
 * docs/evidence/M3-contention-<label>.json. Every run is on the test database (name contains "test").
 *
 *  - same-store:  C concurrent goods receipts on ONE store. They queue behind the store advisory lock.
 *  - multi-store: C concurrent goods receipts, each on its OWN store. No lock queue; only the connection pool.
 */
const RUN = process.env.STOCKAI_CONTENTION === "1";
const LABEL = process.env.STOCKAI_CONTENTION_LABEL ?? "run";
const C = Number(process.env.STOCKAI_CONTENTION_C ?? 20);
const LINES = Number(process.env.STOCKAI_CONTENTION_LINES ?? 10);
const ROUNDS = Number(process.env.STOCKAI_CONTENTION_ROUNDS ?? 2);

type Prepared = { access: StoreAccess; orderId: string; lines: { id: string; productId: string }[] };

async function prepare(owner: Awaited<ReturnType<typeof makeStore>>["owner"], storeId: string, lines: number): Promise<Prepared> {
  const own = await requireStoreAccess(owner, storeId, "order.approve");
  const products = [];
  for (let k = 0; k < lines; k++) products.push(await makeProduct(owner, storeId, { baseUnit: "lon", packSize: 1 }));
  const supplier = await createSupplier(own, { name: `NCC ${storeId.slice(0, 8)} ${Math.random().toString(36).slice(2, 7)}` });
  const quote = await createQuote(own, {
    supplierId: supplier.id,
    expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    lines: products.map((p) => ({ productId: p.id, unitPriceMinor: "1000", moqUnits: 1, leadDays: 2 })),
  });
  await confirmQuote(own, quote.id, (await getQuote(own, quote.id)).version);
  let o = await createOrder(own, { supplierId: supplier.id, quoteId: quote.id, lines: products.map((p) => ({ productId: p.id, qtyOrdered: 4 })) });
  o = await submitOrder(own, o.id, o.version);
  o = await approveOrder(own, o.id, { revision: o.revision, approvedHash: o.contentHash });
  await recordOwnerAnswer(own, o.id, { decision: "CONFIRMED", reference: "thí nghiệm đồng thời" });
  const full = await getOrder(own, o.id);
  return { access: await requireStoreAccess(owner, storeId, "order.receive"), orderId: o.id, lines: full.lines.map((l) => ({ id: l.id, productId: l.productId })) };
}

function classify(err: unknown): string {
  const e = err as { code?: string; message?: string; meta?: unknown };
  const text = `${e?.code ?? ""} ${e?.message ?? ""}`;
  if (text.includes("P2028")) return "P2028";
  if (/deadlock|40P01/i.test(text)) return "DEADLOCK_40P01";
  return e?.code ?? "OTHER";
}

async function runRound(jobs: Array<() => Promise<unknown>>) {
  const t0 = performance.now();
  const results = await Promise.all(
    jobs.map(async (job) => {
      const s = performance.now();
      try {
        await job();
        return { ms: performance.now() - s, ok: true, kind: "OK" };
      } catch (err) {
        const msg = String((err as { message?: string })?.message ?? "").replace(/\s+/g, " ").slice(0, 240);
        return { ms: performance.now() - s, ok: false, kind: classify(err), msg };
      }
    }),
  );
  const wall = performance.now() - t0;
  const ms = results.map((r) => r.ms).sort((a, b) => a - b);
  const pct = (p: number) => Math.round(ms[Math.min(ms.length - 1, Math.floor((p / 100) * ms.length))]!);
  const kinds: Record<string, number> = {};
  for (const r of results) kinds[r.kind] = (kinds[r.kind] ?? 0) + 1;
  const sample = results.find((r) => !r.ok)?.msg ?? null;
  return { wallMs: Math.round(wall), p50Ms: pct(50), p95Ms: pct(95), maxMs: Math.round(ms[ms.length - 1]!), outcomes: kinds, errorSample: sample };
}

describe.skipIf(!RUN)("contention: receipts on one store vs many stores (measurement)", () => {
  it("records outcomes, latency and stock consistency", async () => {
    const report: Record<string, unknown> = { label: LABEL, concurrency: C, linesPerOrder: LINES, rounds: ROUNDS, poolDefault: "pg default (10)", maxWait: "prisma default 2000 ms", timeout: "prisma default 5000 ms" };

    // mode 1: one store, C orders, C concurrent receipts
    const sameRounds = [];
    for (let r = 0; r < ROUNDS; r++) {
      const { store, owner } = await makeStore(`Đồng thời ${r}`);
      const prepared: Prepared[] = [];
      for (let k = 0; k < C; k++) prepared.push(await prepare(owner, store.id, LINES));
      const res = await runRound(prepared.map((p, k) => () => receiveGoods(p.access, p.orderId, { deliveryRef: `DN-${r}-${k}`, lines: p.lines.map((l) => ({ orderLineId: l.id, qtyGood: 1 })) })));
      // consistency: stock per product equals the good units of the receipts that succeeded
      const ledger = await getDb().inventoryMovement.aggregate({ where: { storeId: store.id, sourceType: "PURCHASE" }, _sum: { delta: true }, _count: true });
      const receipts = await getDb().receipt.count({ where: { storeId: store.id } });
      const receiptLines = await getDb().receiptLine.aggregate({ where: { storeId: store.id }, _sum: { qtyGood: true } });
      expect(ledger._sum.delta ?? 0).toBe(receiptLines._sum.qtyGood ?? 0);
      sameRounds.push({ ...res, receiptsSaved: receipts, ledgerUnits: ledger._sum.delta ?? 0, ledgerMovements: ledger._count });
    }
    report.sameStore = sameRounds;

    // mode 2: C stores, one order each, one receipt each (no shared store lock)
    const multiRounds = [];
    for (let r = 0; r < ROUNDS; r++) {
      const jobs: Array<() => Promise<unknown>> = [];
      for (let k = 0; k < C; k++) {
        const { store, owner } = await makeStore(`Đa cửa hàng ${r}-${k}`);
        const p = await prepare(owner, store.id, LINES);
        jobs.push(() => receiveGoods(p.access, p.orderId, { deliveryRef: `DN-M-${r}-${k}`, lines: p.lines.map((l) => ({ orderLineId: l.id, qtyGood: 1 })) }));
      }
      multiRounds.push(await runRound(jobs));
    }
    report.multiStore = multiRounds;

    // mode 3: one store, C concurrent daily-sales submissions for the same product and day (M2 P2028 path)
    const salesRounds = [];
    for (let r = 0; r < ROUNDS; r++) {
      const { store, owner } = await makeStore(`Bán đồng thời ${r}`);
      const own = await requireStoreAccess(owner, store.id, "order.approve");
      const product = await makeProduct(owner, store.id, { baseUnit: "lon", packSize: 1 });
      const date = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
      const res = await runRound(Array.from({ length: C }, () => () => recordDailySales(own, { date, deductStock: false, lines: [{ productId: product.id, qty: 1 }] })));
      const rows = await getDb().dailySale.count({ where: { storeId: store.id, productId: product.id } });
      salesRounds.push({ ...res, rowsSaved: rows });
    }
    report.salesSameDay = salesRounds;

    mkdirSync(path.resolve(process.cwd(), "../../docs/evidence"), { recursive: true });
    writeFileSync(path.resolve(process.cwd(), `../../docs/evidence/M3-contention-${LABEL}.json`), JSON.stringify(report, null, 2) + "\n");
    console.log("CONTENTION", JSON.stringify(report));
  }, 900_000);
});
