import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { drainJobs, PdfTextProvider } from "@stockai/documents";
import { makeTextPdf } from "@stockai/documents/fixtures";
import type { Actor } from "@/lib/server/auth/actor";

// Quotes read from messages and photos, the purchasing budget, order revisions and supplier change requests.
const session = vi.hoisted(() => ({ actor: null as Actor | null }));
vi.mock("@/lib/server/auth/actor", () => ({ getActor: async () => session.actor }));

const { getDb } = await import("@/lib/server/db");
const { getStorage } = await import("@/lib/server/services/uploads");
const { requireStoreAccess } = await import("@/lib/server/permissions/access");
const docs = await import("@/lib/server/services/documents");
const quotes = await import("@/lib/server/services/quotes");
const orders = await import("@/lib/server/services/orders");
const links = await import("@/lib/server/services/supplier-links");
const { createSupplier } = await import("@/lib/server/services/suppliers");
const { updateProduct } = await import("@/lib/server/services/products");
const { updateStore } = await import("@/lib/server/services/stores");
const readRoute = await import("@/app/api/v1/stores/[storeId]/quotes/read/route");
const budgetRoute = await import("@/app/api/v1/stores/[storeId]/budget/route");
const exportRoute = await import("@/app/api/v1/stores/[storeId]/export/route");
const { addMemberDirect, expectCode, makeProduct, makeStore } = await import("./factories");

const ORIGIN = "http://localhost:3000";
const ctx = (storeId: string) => ({ params: Promise.resolve({ storeId }) });
const req = (method: string, path: string, body?: unknown) =>
  new Request(`${ORIGIN}${path}`, { method, headers: { "content-type": "application/json", "idempotency-key": randomUUID(), origin: ORIGIN }, body: body === undefined ? undefined : JSON.stringify(body) });
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();

async function setup() {
  const { store, owner } = await makeStore("USDC store", { country: "US", locale: "en-US" });
  const access = await requireStoreAccess(owner, store.id, "order.approve");
  const cola = await makeProduct(owner, store.id, { sku: "COL-330", name: "Cola 330ml", baseUnit: "can", packSize: 24 });
  const water = await makeProduct(owner, store.id, { sku: "WAT-500", name: "Mineral Water 500ml", baseUnit: "bottle", packSize: 24 });
  const supplier = await createSupplier(access, { name: "Supplier A" });
  session.actor = owner;
  return { store, owner, access, cola, water, supplierId: supplier.id as string };
}
type Setup = Awaited<ReturnType<typeof setup>>;

async function quoted(s: Setup, lines = [{ productId: s.cola.id, unitPriceMinor: "500000", moqUnits: 1, leadDays: 2 }]) {
  const q = await quotes.createQuote(s.access, { supplierId: s.supplierId, expiresAt: inDays(30), shippingFeeMinor: "0", lines });
  await quotes.confirmQuote(s.access, q.id, 1);
  return q.id;
}
async function submitted(s: Setup, qty: number, productId = s.cola.id) {
  const quoteId = await quoted(s, [{ productId, unitPriceMinor: "500000", moqUnits: 1, leadDays: 2 }]);
  const o = await orders.createOrder(s.access, { supplierId: s.supplierId, quoteId, lines: [{ productId, qtyOrdered: qty }] });
  return orders.submitOrder(s.access, o.id, o.version);
}
const approve = (s: Setup, o: { id: string; revision: number; contentHash: string }) => orders.approveOrder(s.access, o.id, { revision: o.revision, approvedHash: o.contentHash });

describe("a quote read from a message or a photo", () => {
  it("reads a message into suggestions, saves nothing, and answers members only", async () => {
    const s = await setup();
    const res = await readRoute.POST(req("POST", `/api/v1/stores/${s.store.id}/quotes/read`, { text: "Cola 330ml 0.45 USDC min 24\nMineral Water 500ml 12.000đ\nDelivery 2 days, valid 10 days" }), ctx(s.store.id));
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(data.lines).toMatchObject([
      { productId: s.cola.id, productName: "Cola 330ml", unitPriceMinor: "450000", moqUnits: 24, warnings: [] },
      { productId: s.water.id, unitPriceMinor: null, warnings: ["OTHER_CURRENCY"] },
    ]);
    expect(await getDb().quote.count({ where: { storeId: s.store.id } })).toBe(0);
    session.actor = (await makeStore("Stranger")).owner;
    expect((await readRoute.POST(req("POST", `/api/v1/stores/${s.store.id}/quotes/read`, { text: "x" }), ctx(s.store.id))).status).toBe(404);
    await expectCode(quotes.readQuoteDraft(s.access, { text: " " }), "VALIDATION_FAILED");
    await expectCode(quotes.readQuoteDraft(s.access, { text: "x".repeat(10_001) }), "VALIDATION_FAILED");
  });

  it("a photo used for a quote can never add stock as an invoice, and serves one store only", async () => {
    const s = await setup();
    const up = await docs.uploadDocument(s.access, { bytes: makeTextPdf(["PRICE LIST", "Cola 330ml 0.45 USDC MOQ 24", "Shipping fee 2 USDC"]), fileName: "quote.pdf", source: "UPLOAD" });
    await expectCode(quotes.readQuoteDraft(s.access, { documentId: up.id }), "DOCUMENT_STATE"); // not recognized yet
    await drainJobs({ db: getDb(), storage: getStorage(), providers: [new PdfTextProvider()] });
    const other = await setup();
    await expectCode(quotes.readQuoteDraft(other.access, { documentId: up.id }), "NOT_FOUND");
    const read = await quotes.readQuoteDraft(s.access, { documentId: up.id });
    expect(read).toMatchObject({ shippingFeeMinor: "2000000", lines: [{ productId: s.cola.id, unitPriceMinor: "450000", moqUnits: 24 }] });

    const input = { supplierId: s.supplierId, expiresAt: inDays(5), shippingFeeMinor: "2000000", lines: [{ productId: s.cola.id, unitPriceMinor: "450000", moqUnits: 24, leadDays: 2 }] };
    await expectCode(quotes.createQuote(s.access, { ...input, source: "DOCUMENT" }), "VALIDATION_FAILED");
    await expectCode(quotes.createQuote(other.access, { ...input, supplierId: other.supplierId, lines: [{ ...input.lines[0]!, productId: other.cola.id }], source: "DOCUMENT", sourceDocumentId: up.id }), "NOT_FOUND");
    const q = await quotes.createQuote(s.access, { ...input, source: "DOCUMENT", sourceDocumentId: up.id });
    expect(await getDb().quote.findUniqueOrThrow({ where: { id: q.id } })).toMatchObject({ status: "DRAFT", source: "DOCUMENT", sourceDocumentId: up.id });
    expect((await docs.getDocument(s.access, up.id)).status).toBe("DISCARDED");
    await expectCode(quotes.createQuote(s.access, { ...input, source: "DOCUMENT", sourceDocumentId: up.id }), "DOCUMENT_STATE");
    await expectCode(docs.confirmDocument(s.access, up.id, { lines: [] } as never, 1), "DOCUMENT_STATE");
    expect(await getDb().inventoryMovement.count({ where: { storeId: s.store.id } })).toBe(0);
  });
});

describe("the purchasing budget", () => {
  it("counts approved orders and the reserve, refuses an approval above what is left, and lets the owner correct the figure", async () => {
    const s = await setup();
    const put = async (body: unknown) => {
      const r = await budgetRoute.PUT(req("PUT", `/api/v1/stores/${s.store.id}/budget`, body), ctx(s.store.id));
      return { status: r.status, body: await r.json() };
    };
    const first = await submitted(s, 10); // 5 USDC, before there is a budget: nothing is checked
    await approve(s, first);
    expect(await put({ availableMinor: "12000000", reserveMinor: "3000000", expectedVersion: 0 })).toMatchObject({ status: 200, body: { data: { source: "OWNER", commitmentsMinor: "5000000", spendableMinor: "4000000", version: 1 } } });
    expect(await put({ availableMinor: "1", reserveMinor: "0", expectedVersion: 0 })).toMatchObject({ status: 409, body: { error: { code: "VERSION_CONFLICT" } } });

    const o = await submitted(s, 9, s.water.id); // 4.5 USDC > 4 left
    await approve(s, o).then(() => expect.fail(), (e) => expect(e).toMatchObject({ code: "OVER_BUDGET", details: { spendableMinor: "4000000", totalMinor: "4500000" } }));
    expect((await orders.getOrder(s.access, o.id)).status).toBe("PENDING_APPROVAL");
    expect((await put({ availableMinor: "12500000", reserveMinor: "3000000", expectedVersion: 1 })).status).toBe(200);
    expect((await approve(s, o)).status).toBe("APPROVED");
    const g = await (await budgetRoute.GET(req("GET", `/api/v1/stores/${s.store.id}/budget`), ctx(s.store.id))).json();
    expect(g.data).toMatchObject({ commitmentsMinor: "9500000", spendableMinor: "0" });
    session.actor = await addMemberDirect(s.store.id, "STAFF");
    expect((await budgetRoute.GET(req("GET", `/api/v1/stores/${s.store.id}/budget`), ctx(s.store.id))).status).toBe(403);
  });

  it("two approvals at the same moment cannot spend the same money twice", async () => {
    const s = await setup();
    const [a, b] = [await submitted(s, 10), await submitted(s, 10, s.water.id)];
    await budgetRoute.PUT(req("PUT", `/api/v1/stores/${s.store.id}/budget`, { availableMinor: "6000000", reserveMinor: "0", expectedVersion: 0 }), ctx(s.store.id));
    const r = await Promise.allSettled([approve(s, a), approve(s, b)]);
    expect(r.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(r.find((x) => x.status === "rejected")).toMatchObject({ reason: { code: "OVER_BUDGET" } });
  });
});

describe("changes before the supplier agreed", () => {
  it("the supplier asks for a change: the order stays as it is, then the owner revises and approves again", async () => {
    const s = await setup();
    const o = await approve(s, await submitted(s, 24));
    const token = (await links.createSupplierLink(s.access, o.id, {})).url.split("#")[1]!;
    await expectCode(links.respondSupplierLink(token, { decision: "CHANGE_REQUESTED" }), "VALIDATION_FAILED");
    const answer = await links.respondSupplierLink(token, { decision: "CHANGE_REQUESTED", note: "Only 20 left", proposal: { deliveryDate: "2027-02-01", lines: [{ qty: "20", unitPriceMinor: "500000" }] } });
    expect(answer).toMatchObject({ decision: "CHANGE_REQUESTED", replayed: false });
    const seen = await orders.getOrder(s.access, o.id);
    expect(seen).toMatchObject({ status: "APPROVED", totalMinor: o.totalMinor, confirmations: [{ decision: "CHANGE_REQUESTED", source: "SUPPLIER_LINK" }] });
    expect(await links.respondSupplierLink(token, { decision: "CONFIRMED" })).toMatchObject({ decision: "CHANGE_REQUESTED", replayed: true });
    expect(await getDb().supplierChangeRequest.findFirst({ where: { orderId: o.id } })).toMatchObject({ note: "Only 20 left", proposal: { deliveryDate: "2027-02-01", lines: [{ productName: "Cola 330ml", qty: 20, unitPriceMinor: null }] } });

    const fresh = (await links.createSupplierLink(s.access, o.id, {})).url.split("#")[1]!;
    const draft = await orders.reviseOrder(s.access, o.id, "Supplier has only 20", seen.version);
    expect(draft).toMatchObject({ status: "DRAFT", revision: o.revision + 1 });
    await expectCode(links.respondSupplierLink(fresh, { decision: "CONFIRMED" }), "LINK_REVOKED");
    // the old approval is worth nothing for the new revision
    const again = await orders.submitOrder(s.access, o.id, draft.version);
    await expect(orders.approveOrder(s.access, o.id, { revision: o.revision, approvedHash: o.contentHash })).rejects.toMatchObject({ status: 409 });
    expect((await approve(s, again)).status).toBe("APPROVED");
  });
});

describe("the store's own data", () => {
  it("only the owner gets the file, it holds this store only, and no secrets", async () => {
    const s = await setup();
    const other = await setup();
    const o = await approve(s, await submitted(s, 24));
    const link = await links.createSupplierLink(s.access, o.id, {});
    const get = (storeId: string) => exportRoute.GET(req("GET", `/api/v1/stores/${storeId}/export`), ctx(storeId));
    session.actor = await addMemberDirect(s.store.id, "MANAGER");
    expect((await get(s.store.id)).status).toBe(403);
    session.actor = other.owner;
    expect((await get(s.store.id)).status).toBe(404);
    session.actor = s.owner;
    const text = await (await get(s.store.id)).text();
    const file = JSON.parse(text);
    expect(file).toMatchObject({ format: "stockai-store-export", store: { id: s.store.id }, incompleteTables: [], orders: [{ number: o.number, totalMinor: "12000000" }] });
    expect(file.products).toHaveLength(2);
    expect(text).not.toContain(other.store.id);
    expect(text).not.toContain(link.url.split("#")[1]!);
    expect(text).not.toMatch(/tokenHash|token_hash|rawJson|@test\.local/);
    expect(await getDb().auditEvent.count({ where: { storeId: s.store.id, action: "store.export" } })).toBe(1);
  });
});

describe("store settings", () => {
  it("a new minimum or maximum stock counts as new input for the forecast; a rename does not", async () => {
    const s = await setup();
    const revision = async () => (await getDb().store.findUniqueOrThrow({ where: { id: s.store.id } })).dataRevision;
    const r0 = await revision();
    const p = await updateProduct(s.access, s.cola.id, s.cola.version, { minQty: 10, maxQty: 200 });
    const r1 = await revision();
    expect(Number(r1)).toBeGreaterThan(Number(r0));
    await updateProduct(s.access, s.cola.id, p.version, { name: "Cola can 330ml" });
    expect(await revision()).toBe(r1);
  });

  it("keeps the age at which a count is out of date", async () => {
    const s = await setup();
    expect((await updateStore(s.access, { staleCountHours: 72 })).staleCountHours).toBe(72);
    await expect(getDb().store.update({ where: { id: s.store.id }, data: { staleCountHours: 5 } })).rejects.toThrow();
  });
});
