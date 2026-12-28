import { describe, expect, it } from "vitest";
import { parseInvoiceText } from "@stockai/domain";
import { extractText, getDocumentProxy } from "unpdf";
import { drainForecastJobs } from "@stockai/forecast/job";
import { bestOffer, priceBasket, startBasket } from "@/components/app/procurement/basket";
import { getDb } from "@/lib/server/db";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { nextTask, stagesDone, stagesOf, TASK_WHO, type GuideInput } from "@/lib/server/procurement/guide";
import { payGaps, type VaultFigures } from "@/lib/server/procurement/readiness";
import { setBudget } from "@/lib/server/services/budget";
import { getBuyPlan } from "@/lib/server/services/buy-plan";
import { demoInvoice, demoProgress, openDemoStore } from "@/lib/server/services/demo-store";
import { orderTodos, storeTodos } from "@/lib/server/services/next-actions";
import * as orders from "@/lib/server/services/orders";
import { firstOrderPath, getSetup } from "@/lib/server/services/setup";
import { createSupplier } from "@/lib/server/services/suppliers";
import { confirmQuote, createQuote } from "@/lib/server/services/quotes";
import { addMemberDirect, expectCode, makeProduct, makeStore, makeUser } from "./factories";

const NOW = Date.UTC(2026, 11, 27);
const base: GuideInput = { status: "SUPPLIER_CONFIRMED", arc: true, configured: true, linkSent: true, changeRequested: false, hasReceipts: false, open: true, escrow: null, live: false, confirmBy: null, shipBy: null, inspectBy: null, disputeOpen: false, paymentSettled: false, now: NOW };
const task = (over: Partial<GuideInput>) => nextTask({ ...base, ...over });
const past = NOW - 1;
const later = NOW + 1;

describe("what an order waits for", () => {
  it("before the supplier agrees", () => {
    expect(task({ status: "DRAFT" })).toBe("SUBMIT");
    expect(task({ status: "PENDING_APPROVAL" })).toBe("APPROVE");
    expect(task({ status: "APPROVED", linkSent: false })).toBe("SEND_LINK");
    expect(task({ status: "APPROVED" })).toBe("WAIT_SUPPLIER");
    expect(task({ status: "APPROVED", changeRequested: true })).toBe("REVISE");
    expect(task({ status: "REJECTED" })).toBe("ENDED");
  });

  it("the money: secured, accepted, shipped, received, released", () => {
    expect(task({})).toBe("SECURE");
    expect(task({ configured: false })).toBe("PAY_OFF");
    expect(task({ live: true })).toBe("WAIT_SECURE");
    expect(task({ escrow: "Authorized" })).toBe("WAIT_SECURE");
    expect(task({ escrow: "Funded", confirmBy: later })).toBe("WAIT_ACCEPT");
    expect(task({ escrow: "Confirmed", shipBy: later })).toBe("WAIT_SHIP");
    expect(task({ escrow: "Shipped", inspectBy: later })).toBe("RECEIVE");
    expect(task({ escrow: "Shipped", inspectBy: later, hasReceipts: true })).toBe("RELEASE");
    expect(task({ escrow: "Settled", status: "RECEIVED", hasReceipts: true, open: false })).toBe("COMPLETE");
    expect(task({ escrow: "Settled", status: "CLOSED" })).toBe("DONE");
  });

  it("a supplier who does not act: the money comes back, or the resolver decides; exactly at the deadline", () => {
    expect(task({ escrow: "Funded", confirmBy: NOW })).toBe("TAKE_BACK");
    expect(task({ escrow: "Confirmed", shipBy: past })).toBe("TAKE_BACK");
    expect(task({ escrow: "Shipped", inspectBy: past })).toBe("ESCALATE");
    expect(task({ escrow: "Refunded" })).toBe("SECURE_AGAIN");
  });

  it("never points at paying the supplier while a problem is open", () => {
    for (const escrow of [null, "Authorized", "Funded", "Confirmed", "Shipped", "Disputed", "Settled", "Refunded", "PartiallySettled", "Revoked"] as const)
      for (const hasReceipts of [true, false]) expect(task({ escrow, hasReceipts, disputeOpen: true, confirmBy: later, shipBy: later, inspectBy: later })).not.toBe("RELEASE");
    expect(task({ escrow: "Shipped", inspectBy: later, disputeOpen: true })).toBe("ASK_DECISION");
    expect(task({ escrow: "Disputed", disputeOpen: true })).toBe("WAIT_DECISION");
    expect(TASK_WHO.WAIT_DECISION).toBe("RESOLVER");
    expect(task({ escrow: "Refunded", disputeOpen: true })).toBe("CLOSE_DISPUTE");
  });

  it("without a vault, payment is written down by hand", () => {
    expect(task({ arc: false })).toBe("RECEIVE");
    expect(task({ arc: false, status: "PARTIALLY_RECEIVED", hasReceipts: true })).toBe("RECEIVE_REST");
    expect(task({ arc: false, status: "RECEIVED", hasReceipts: true })).toBe("RECORD_PAYMENT");
    expect(task({ arc: false, status: "RECEIVED", hasReceipts: true, paymentSettled: true })).toBe("COMPLETE");
    expect(stagesOf(false)).not.toContain("SECURED");
  });

  it("the timeline ticks only what happened", () => {
    const seen = { approved: true, shipped: false, paid: true };
    expect(stagesDone({ ...base, status: "RECEIVED", hasReceipts: true, open: false }, seen)).toMatchObject({ SECURED: false, RECEIVED: true, PAID: false, COMPLETED: false });
    expect(stagesDone({ ...base, escrow: "Refunded" }, seen)).toMatchObject({ SECURED: false, PAID: false });
    expect(stagesDone({ ...base, escrow: "Disputed" }, seen)).toMatchObject({ SECURED: true, PAID: false });
  });
});

describe("what stands between an order and its payment", () => {
  const u = (n: number) => String(Math.round(n * 1_000_000));
  const vault: VaultFigures = { freeMinor: u(10), lockedMinor: "0", spentTodayMinor: "0", spentPeriodMinor: "0", maxOrderMinor: u(2), maxDailyMinor: u(4), maxPeriodMinor: u(8), maxLockedMinor: u(4), frozen: false, dayEnd: new Date(later).toISOString(), periodEnd: new Date(later).toISOString() };
  const gaps = (over: Partial<VaultFigures> = {}, amount = 2) => payGaps({ amountMinor: u(amount), vault: { ...vault, ...over }, ceilingMinor: u(2), wallet: { allowed: true }, now: NOW });

  it("nothing is missing, up to the limit itself", () => expect(gaps()).toEqual([]));
  it("names every limit that is passed", () => {
    expect(gaps({}, 2.000001)).toEqual(["TOO_LARGE", "LIMIT_ORDER"]);
    // a vault without ceilings: a larger order only needs a higher limit, which the owner sets
    expect(payGaps({ amountMinor: u(5000), vault: { ...vault, freeMinor: u(9000) }, ceilingMinor: null, wallet: { allowed: true }, now: NOW })).toEqual(["LIMIT_ORDER", "LIMIT_DAY", "LIMIT_PERIOD", "LIMIT_LOCKED"]);
    expect(gaps({ spentTodayMinor: u(3) })).toEqual(["LIMIT_DAY"]);
    expect(gaps({ spentPeriodMinor: u(7) })).toEqual(["LIMIT_PERIOD"]);
    expect(gaps({ lockedMinor: u(3) })).toEqual(["LIMIT_LOCKED"]);
    expect(gaps({ freeMinor: u(1) })).toEqual(["BALANCE"]);
    expect(gaps({ frozen: true })).toEqual(["FROZEN"]);
  });
  it("a day that has ended no longer counts", () => expect(gaps({ spentTodayMinor: u(4), dayEnd: new Date(NOW).toISOString() })).toEqual([]));
  it("no vault, no supplier wallet, a wallet not allowed yet", () => {
    const i = { amountMinor: u(1), ceilingMinor: u(2), now: NOW };
    expect(payGaps({ ...i, vault: null, wallet: null })).toEqual(["VAULT", "SUPPLIER_WALLET"]);
    expect(payGaps({ ...i, vault, wallet: { allowed: false } })).toEqual(["SUPPLIER_ALLOW"]);
  });
});

describe("the same goods at every supplier", () => {
  const line = (productId: string, unitPriceMinor: string, moq: number) => ({ productId, name: productId, baseUnit: "can", unitPriceMinor, moq, leadDays: 2 });
  const offer = (id: string, shippingFeeMinor: string, lines: ReturnType<typeof line>[]) => ({ id, supplierId: `s-${id}`, supplierName: id, currency: "USDC", shippingFeeMinor, expiresAt: "", lines }) as never as Parameters<typeof priceBasket>[0];
  const a = offer("a", "500000", [line("cola", "300000", 24), line("milk", "1000000", 12)]);
  const b = offer("b", "0", [line("cola", "250000", 48)]);

  it("adds the delivery fee, raises to the minimum and says what is not sold", () => {
    expect(startBasket(b, [{ productId: "cola", qty: 30 }, { productId: "milk", qty: 12 }])).toEqual([{ productId: "cola", qty: "48" }]);
    expect(priceBasket(a, [{ productId: "cola", qty: "24" }])).toMatchObject({ goods: 7_200_000n, total: 7_700_000n, tooFew: [], lacks: [] });
    expect(priceBasket(b, [{ productId: "cola", qty: "24" }, { productId: "milk", qty: "12" }])).toMatchObject({ tooFew: ["cola"], lacks: ["milk"] });
  });
  it("shows no total for a quantity it cannot read", () => {
    for (const qty of ["", "1.5", "-3", "1e3", "ten"]) expect(priceBasket(a, [{ productId: "cola", qty }]).total).toBeNull();
  });
  it("starts with the supplier who has most of the goods, then the lowest total", () => {
    expect(bestOffer([b, a], [{ productId: "cola", qty: 24 }, { productId: "milk", qty: 12 }])!.id).toBe("a");
    // 48 x 0.25 + 0 is less than 48 x 0.30 + 0.50
    expect(bestOffer([a, b], [{ productId: "cola", qty: 48 }])!.id).toBe("b");
  });
});

describe("the setup continues where it stopped", () => {
  it("products, then the vault or later, then the budget", async () => {
    const { store, owner } = await makeStore("Setup (SYNTHETIC)");
    await getDb().store.update({ where: { id: store.id }, data: { mode: "ARC_TESTNET" } });
    const access = await requireStoreAccess(owner, store.id, "store.read");
    expect((await getSetup(access, "")).current).toBe("PRODUCTS");
    await makeProduct(owner, store.id);
    expect((await getSetup(access, "")).current).toBe("VAULT");
    expect(await getSetup(access, `x,${store.id}`)).toMatchObject({ current: "BUDGET", later: true });
    await setBudget(access, { availableMinor: "5000000", reserveMinor: "0", expectedVersion: 0 } as never);
    expect((await getSetup(access, store.id)).current).toBe("START");
    // leaving it for later never marks it as done
    expect((await getSetup(access, store.id)).done.VAULT).toBe(false);
    expect((await getSetup(access, "")).current).toBe("VAULT");
    // staff are not asked for the owner's wallet or budget
    const staff = await requireStoreAccess(await addMemberDirect(store.id, "STAFF"), store.id, "store.read");
    expect((await getSetup(staff, "")).steps).toEqual(["STORE", "PRODUCTS", "START"]);
  });
});

describe("the sample store", () => {
  it("is one per person, marked synthetic, and holds no order, wallet or transaction", async () => {
    const me = await makeUser("demo");
    const { storeId } = await openDemoStore(me, "vi", "Asia/Ho_Chi_Minh");
    expect((await openDemoStore(me, "en", "UTC")).storeId).toBe(storeId);
    const db = getDb();
    const where = { storeId };
    expect(await db.store.findUniqueOrThrow({ where: { id: storeId } })).toMatchObject({ isSynthetic: true, ownerUserId: me.userId });
    expect(await Promise.all([db.purchaseOrder.count({ where }), db.ownerWallet.count({ where }), db.chainVault.count({ where }), db.chainOperation.count({ where })])).toEqual([0, 0, 0, 0]);
    for (const s of await db.supplier.findMany({ where })) expect(s.name).toContain("SYNTHETIC");
    const other = (await openDemoStore(await makeUser("demo2"), "en", "UTC")).storeId;
    expect(other).not.toBe(storeId);
    await expectCode(requireStoreAccess(me, other, "store.read"), "NOT_FOUND");
  });

  it("leads from a suggestion to one approved order inside the test limit, and the dashboard follows", async () => {
    const me = await makeUser("demo3");
    const { storeId } = await openDemoStore(me, "en", "UTC");
    await drainForecastJobs({ db: getDb() }, 500); // other test files may have left jobs in the queue
    const access = await requireStoreAccess(me, storeId, "order.create");
    expect((await storeTodos(access)).reorder?.n).toBeGreaterThan(0);
    const plan = await getBuyPlan(access, false);
    const offer = bestOffer(plan.offers, plan.needs)!;
    const p = priceBasket(offer, startBasket(offer, plan.needs));
    expect(p.lines.length).toBeGreaterThan(1);
    expect(p.total! > 0n && p.total! <= 2_000_000n).toBe(true);
    const make = (expectedTotalMinor: string) => orders.createOrder(access, { supplierId: offer.supplierId, quoteId: offer.id, lines: p.lines.map((l) => ({ productId: l.productId, qtyOrdered: Number(l.qty) })), expectedTotalMinor } as never);
    // the total on the screen is the total that is ordered, or nothing is
    await expect(make((p.total! + 1n).toString())).rejects.toThrow();
    let o = await make(p.total!.toString());
    expect(o.totalMinor).toBe(p.total!.toString());
    expect((await orderTodos(access)).mine[0]).toMatchObject({ task: "SUBMIT", orderId: o.id });
    o = await orders.submitOrder(access, o.id, o.version);
    expect((await orderTodos(access)).mine[0]).toMatchObject({ task: "APPROVE" });
    const staff = await requireStoreAccess(await addMemberDirect(storeId, "STAFF"), storeId, "order.read");
    expect((await orderTodos(staff)).mine.map((x) => x.task)).not.toContain("APPROVE");
    await orders.approveOrder(access, o.id, { revision: o.revision, approvedHash: o.contentHash });
    expect((await orderTodos(access)).mine[0]).toMatchObject({ task: "SEND_LINK" });
    expect(await demoProgress(access)).toMatchObject({ orderId: o.id, supplier: false, vault: false, paid: false });
  });

  it("its invoice says SYNTHETIC, can be read, and exists in no real store", async () => {
    const me = await makeUser("demo4");
    const { storeId } = await openDemoStore(me, "vi", "Asia/Ho_Chi_Minh");
    const pdf = await demoInvoice(await requireStoreAccess(me, storeId, "document.upload"));
    const text = (await extractText(await getDocumentProxy(new Uint8Array(pdf)), { mergePages: false })).text.join("\n");
    expect(text).toContain("SYNTHETIC");
    const d = parseInvoiceText(text.split("\n").map((t) => ({ text: t, confidence: 100 })), { defaultCurrency: "USDC" });
    expect(d).toMatchObject({ currency: "USDC", totalMinor: "384000" });
    expect(d.lines.map((l) => [l.qty, l.unitCostMinor])).toEqual([[24, "8000"], [30, "4000"], [24, "3000"]]);
    const real = await makeStore("Real");
    await expectCode(demoInvoice(await requireStoreAccess(real.owner, real.store.id, "document.upload")), "NOT_FOUND");
  });
});

describe("the path to the first order", () => {
  it("follows the store's records, and is gone after the first order; a viewer has none", async () => {
    const { store, owner } = await makeStore();
    const access = await requireStoreAccess(owner, store.id, "store.read");
    const done = async () => (await firstOrderPath(access, await getSetup(access, "")))?.steps.map((s) => [s.key, s.done]);
    expect(await done()).toEqual([["count", false], ["sales", false], ["price", false], ["order", false]]);
    const product = await makeProduct(owner, store.id);
    const supplier = await createSupplier(access, { name: "NCC (SYNTHETIC)", preferredChannel: "PHONE" });
    const q = await createQuote(access, { supplierId: supplier.id, expiresAt: new Date(Date.now() + 86_400_000).toISOString(), lines: [{ productId: product.id, unitPriceMinor: "5000", moqUnits: 1, leadDays: 1 }] });
    expect(await done()).toEqual([["count", false], ["sales", false], ["price", false], ["order", false]]);
    // the version that comes back with the draft is the one the confirmation needs
    await confirmQuote(access, q.id, q.version);
    expect((await done())?.[2]).toEqual(["price", true]);
    const viewer = await addMemberDirect(store.id, "VIEWER");
    expect(await firstOrderPath(await requireStoreAccess(viewer, store.id, "store.read"), { products: 1, counted: 0 })).toBeNull();
    await orders.createOrder(access, { supplierId: supplier.id, quoteId: q.id, lines: [{ productId: product.id, qtyOrdered: 1 }], expectedDeliveryDate: new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10) } as never);
    expect(await done()).toBeUndefined();
  });
});
