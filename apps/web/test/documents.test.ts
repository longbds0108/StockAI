import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { getStorage } from "@/lib/server/services/uploads";
import { ExtractionError, PdfTextProvider, TesseractProvider, drainJobs, type ExtractionProvider, type ReviewDraft } from "@stockai/documents";
import { makeBlankPdf, makeInvoicePng, makeTextPdf, SYNTHETIC_INVOICE_LINES } from "@stockai/documents/fixtures";
import type { Actor } from "@/lib/server/auth/actor";

const session = vi.hoisted(() => ({ actor: null as Actor | null }));
vi.mock("@/lib/server/auth/actor", () => ({ getActor: async () => session.actor }));

const uploadRoute = await import("@/app/api/v1/stores/[storeId]/documents/route");
const docRoute = await import("@/app/api/v1/stores/[storeId]/documents/[documentId]/route");
const fileRoute = await import("@/app/api/v1/stores/[storeId]/documents/[documentId]/file/route");
const draftRoute = await import("@/app/api/v1/stores/[storeId]/documents/[documentId]/draft/route");
const confirmRoute = await import("@/app/api/v1/stores/[storeId]/documents/[documentId]/confirm/route");
const retryRoute = await import("@/app/api/v1/stores/[storeId]/documents/[documentId]/retry/route");
const manualRoute = await import("@/app/api/v1/stores/[storeId]/documents/[documentId]/manual/route");
const discardRoute = await import("@/app/api/v1/stores/[storeId]/documents/[documentId]/discard/route");
const { getDb } = await import("@/lib/server/db");
const { requireStoreAccess } = await import("@/lib/server/permissions/access");
const docs = await import("@/lib/server/services/documents");
const inv = await import("@/lib/server/services/inventory");
const { makeStore, makeProduct, addMemberDirect } = await import("./factories");

const ORIGIN = "http://localhost:3000";
const ctx = <P extends object>(params: P) => ({ params: Promise.resolve(params) });
const tesseract = new TesseractProvider();
const realProviders: ExtractionProvider[] = [new PdfTextProvider(), tesseract];
afterAll(() => tesseract.close());

function uploadReq(storeId: string, bytes: Uint8Array, name: string, source = "UPLOAD") {
  const form = new FormData();
  form.set("file", new File([new Uint8Array(bytes)], name));
  form.set("source", source);
  return new Request(`${ORIGIN}/api/v1/stores/${storeId}/documents`, { method: "POST", headers: { origin: ORIGIN }, body: form });
}
const jsonReq = (method: string, path: string, body: unknown, ifMatch?: number) =>
  new Request(`${ORIGIN}${path}`, {
    method,
    headers: { "content-type": "application/json", "idempotency-key": randomUUID(), origin: ORIGIN, ...(ifMatch ? { "if-match": String(ifMatch) } : {}) },
    body: JSON.stringify(body),
  });
const getReq = (path: string) => new Request(`${ORIGIN}${path}`, { headers: { origin: ORIGIN } });
const runWorker = (providers = realProviders) => drainJobs({ db: getDb(), storage: getStorage(), providers });

async function storeWithCatalog() {
  const { store, owner } = await makeStore("Docs store");
  const coca = await makeProduct(owner, store.id, { sku: "COCA-330", name: "Coca-Cola lon 330ml", baseUnit: "lon", packSize: 24 });
  const mi = await makeProduct(owner, store.id, { sku: "HH-01", name: "Mì Hảo Hảo tôm chua cay", baseUnit: "gói", packSize: 30 });
  const nuoc = await makeProduct(owner, store.id, { sku: "AQ-500", name: "Nước suối Aquafina 500ml", baseUnit: "chai", packSize: 24 });
  session.actor = owner;
  return { store, owner, coca, mi, nuoc };
}

async function upload(storeId: string, bytes: Uint8Array, name: string) {
  const res = await uploadRoute.POST(uploadReq(storeId, bytes, name), ctx({ storeId }));
  return { res, body: await res.json() };
}

/** The review form's payload: what a person sends after looking at the draft. */
function reviewPayload(d: ReviewDraft) {
  return {
    supplierName: d.supplierName,
    invoiceNumber: d.invoiceNumber,
    documentDate: d.documentDate,
    totalMinor: d.totalMinor,
    shippingFeeMinor: d.shippingFeeMinor,
    lines: d.lines.map((l, i) => ({
      sourceIndex: i,
      rawName: l.rawName,
      productId: l.productId,
      qty: l.qty,
      unit: l.unit,
      unitsPerUnit: l.unitsPerUnit,
      unitCostMinor: l.unitCostMinor,
      lineTotalMinor: l.lineTotalMinor,
      include: l.include,
    })),
  };
}

beforeEach(() => {
  session.actor = null;
});

describe("upload → OCR draft → review → confirm (golden document flow)", () => {
  it("a PDF e-invoice becomes RECEIPT movements only after confirmation", async () => {
    const { store, coca, mi, nuoc } = await storeWithCatalog();
    const { res, body } = await upload(store.id, makeTextPdf(SYNTHETIC_INVOICE_LINES), "hoa-don.pdf");
    expect(res.status).toBe(201);
    expect(body.data).toMatchObject({ status: "QUEUED", contentType: "application/pdf", pageCount: 1, draft: null });
    const id = body.data.id as string;

    expect(await runWorker()).toEqual(["done"]);
    const doc = (await (await docRoute.GET(getReq(`/api/v1/stores/${store.id}/documents/${id}`), ctx({ storeId: store.id, documentId: id }))).json()).data;
    expect(doc.status).toBe("NEEDS_REVIEW");
    expect(doc.draft).toMatchObject({ status: "DRAFT", provider: "pdf-text", version: 1 });
    expect(doc.draft).not.toHaveProperty("rawJson");
    const d = doc.draft.data as ReviewDraft;
    expect(d.invoiceNumber).toBe("SYN-0042");
    // matching + unit suggestion: "Thung" → pack size, "Chai" → base unit
    expect(d.lines.map((l) => [l.productId, l.qty, l.unitsPerUnit])).toEqual([
      [coca.id, 2, 24],
      [mi.id, 1, 30],
      [nuoc.id, 12, 1],
    ]);

    // OCR alone changed no stock
    const access = await requireStoreAccess(session.actor!, store.id, "inventory.move");
    expect((await inv.getInventoryItem(access, coca.id)).onHand).toBeNull();

    // the person fixes one line (2 thùng was really 3) and confirms
    const payload = reviewPayload(d);
    payload.lines[0]!.qty = 3;
    payload.lines[0]!.lineTotalMinor = "540000";
    const confirm = await confirmRoute.POST(jsonReq("POST", `/api/v1/stores/${store.id}/documents/${id}/confirm`, payload, 1), ctx({ storeId: store.id, documentId: id }));
    expect(confirm.status).toBe(201);
    expect((await confirm.json()).data).toMatchObject({ movements: 3, receivedUnits: 3 * 24 + 30 + 12 });

    expect((await inv.getInventoryItem(access, coca.id)).onHand).toBe(72);
    expect((await inv.getInventoryItem(access, mi.id)).onHand).toBe(30);
    expect((await inv.getInventoryItem(access, nuoc.id)).onHand).toBe(12);
    const [m] = (await inv.listMovements(access, coca.id, { limit: 5 })).items;
    expect(m).toMatchObject({ type: "RECEIPT", delta: 72, sourceType: "DOCUMENT", sourceId: id, sourceLine: 0 });
    expect(await inv.reconcileStore(access)).toEqual([]);

    // a second confirm (double click / replay with a new key) changes nothing
    const again = await confirmRoute.POST(jsonReq("POST", `/api/v1/stores/${store.id}/documents/${id}/confirm`, payload, 1), ctx({ storeId: store.id, documentId: id }));
    expect(again.status).toBe(409);
    expect((await inv.getInventoryItem(access, coca.id)).onHand).toBe(72);

    // the confirmed draft is frozen in the database
    await expect(getDb().extractionDraft.updateMany({ where: { documentId: id }, data: { provider: "x" } })).rejects.toThrow(/frozen/);
    await expect(getDb().document.deleteMany({ where: { id } })).rejects.toThrow(/append-only/);
    const audit = await getDb().auditEvent.findMany({ where: { storeId: store.id, resourceId: id }, select: { action: true } });
    expect(audit.map((a) => a.action).sort()).toEqual(["document.confirm", "document.upload"]);
  });

  it("an invoice photo goes through the real Tesseract engine", async () => {
    const { store, coca } = await storeWithCatalog();
    const { body } = await upload(store.id, await sharp(await makeInvoicePng()).jpeg({ quality: 85 }).toBuffer(), "anh-hoa-don.jpg");
    expect(body.data.contentType).toBe("image/jpeg");
    expect(await runWorker()).toEqual(["done"]);
    const doc = await docs.getDocument(await requireStoreAccess(session.actor!, store.id, "inventory.read"), body.data.id);
    expect(doc.draft?.provider).toBe("tesseract-vie");
    expect(doc.draft!.confidence).toBeGreaterThan(0.6);
    const first = doc.draft!.data.lines.find((l) => l.productId === coca.id);
    expect(first).toMatchObject({ qty: 2, unitCostMinor: "180000", unitsPerUnit: 24 });
  }, 120_000);
});

describe("validation and duplicates", () => {
  it("rejects wrong types, disguised files and oversize uploads; nothing is stored", async () => {
    const { store } = await storeWithCatalog();
    const html = await upload(store.id, new TextEncoder().encode("<html><script>alert(1)</script></html>"), "hoa-don.pdf");
    expect(html.res.status).toBe(415);
    expect(html.body.error.code).toBe("UNSUPPORTED_FILE");
    const heic = new Uint8Array(32);
    heic.set(new TextEncoder().encode("ftypheic"), 4);
    expect((await upload(store.id, heic, "IMG_0001.HEIC")).body.error).toMatchObject({ code: "UNSUPPORTED_FILE", details: { reason: "HEIC_UNSUPPORTED" } });
    expect((await upload(store.id, makeTextPdf(["x"], 11), "dai.pdf")).body.error.details).toMatchObject({ reason: "TOO_MANY_PAGES" });
    expect((await upload(store.id, new Uint8Array(10 * 1024 * 1024 + 1), "big.jpg")).res.status).toBe(413);
    expect(await getDb().document.count({ where: { storeId: store.id } })).toBe(0);
  });

  it("detects the same file (hash) and the same invoice (supplier + number)", async () => {
    const { store } = await storeWithCatalog();
    const pdf = makeTextPdf(SYNTHETIC_INVOICE_LINES);
    const first = await upload(store.id, pdf, "a.pdf");
    const dup = await upload(store.id, pdf, "a-copy.pdf");
    expect(dup.res.status).toBe(409);
    expect(dup.body.error).toMatchObject({ code: "DOCUMENT_DUPLICATE", details: { documentId: first.body.data.id } });

    // a different file of the same invoice (re-scan) is caught at confirmation
    const rescan = await upload(store.id, makeTextPdf([...SYNTHETIC_INVOICE_LINES, "Ban sao (SYNTHETIC)"]), "b.pdf");
    expect(rescan.res.status).toBe(201);
    await runWorker();
    const access = await requireStoreAccess(session.actor!, store.id, "extraction.confirm");
    const a = await docs.getDocument(access, first.body.data.id);
    await docs.confirmDocument(access, a.id, reviewPayload(a.draft!.data), a.draft!.version);
    const b = await docs.getDocument(access, rescan.body.data.id);
    await expect(docs.confirmDocument(access, b.id, reviewPayload(b.draft!.data), b.draft!.version)).rejects.toMatchObject({ code: "DUPLICATE_INVOICE", details: { documentId: a.id } });
  });

  it("refuses confirmation without a product, with fractional units, or with another store's product", async () => {
    const { store } = await storeWithCatalog();
    const other = await makeStore("Other");
    const foreign = await makeProduct(other.owner, other.store.id, { sku: "X1" });
    const { body } = await upload(store.id, makeTextPdf(SYNTHETIC_INVOICE_LINES), "c.pdf");
    await runWorker();
    const access = await requireStoreAccess(session.actor!, store.id, "extraction.confirm");
    const d = await docs.getDocument(access, body.data.id);
    const url = `/api/v1/stores/${store.id}/documents/${d.id}/confirm`;
    const send = (p: unknown) => confirmRoute.POST(jsonReq("POST", url, p, d.draft!.version), ctx({ storeId: store.id, documentId: d.id }));

    const noProduct = reviewPayload(d.draft!.data);
    noProduct.lines[0]!.productId = null;
    expect((await send(noProduct)).status).toBe(422);
    const fraction = reviewPayload(d.draft!.data);
    fraction.lines[0]!.qty = 1.5;
    fraction.lines[0]!.unitsPerUnit = 1;
    expect((await send(fraction)).status).toBe(422);
    const crossTenant = reviewPayload(d.draft!.data);
    crossTenant.lines[0]!.productId = foreign.id;
    expect((await send(crossTenant)).status).toBe(422);
    const nothing = reviewPayload(d.draft!.data);
    nothing.lines.forEach((l) => (l.include = false));
    expect((await send(nothing)).status).toBe(422);
    expect(await getDb().inventoryMovement.count({ where: { storeId: store.id } })).toBe(0);
  });
});

describe("OCR failures, retry and manual entry", () => {
  it("a transient engine error retries with backoff, then fails; retry and manual entry recover", async () => {
    const { store, coca } = await storeWithCatalog();
    let calls = 0;
    // test double for an engine outage (labelled: it produces no data, only errors)
    const flaky: ExtractionProvider = {
      name: "test-outage",
      supports: () => true,
      extract: async () => {
        calls++;
        throw new ExtractionError("ENGINE_FAILED", true, "engine unavailable (test)");
      },
    };
    const blank = await sharp({ create: { width: 900, height: 700, channels: 3, background: "#fff" } }).png().toBuffer();
    const { body } = await upload(store.id, blank, "x.png");
    const id = body.data.id as string;
    expect(await runWorker([flaky])).toEqual(["retry"]);
    let doc = await getDb().document.findUniqueOrThrow({ where: { id } });
    expect(doc).toMatchObject({ status: "QUEUED", lastError: "ENGINE_FAILED" });
    // backoff: not due yet
    expect(await runWorker([flaky])).toEqual([]);
    // make the remaining attempts due now and exhaust them
    for (let i = 0; i < 2; i++) {
      await getDb().outboxJob.updateMany({ where: { aggregateId: id }, data: { dueAt: new Date(Date.now() - 1000) } });
      await runWorker([flaky]);
    }
    expect(calls).toBe(3);
    doc = await getDb().document.findUniqueOrThrow({ where: { id } });
    expect(doc.status).toBe("FAILED");

    // the owner retries: a new job; the real engine finds no text → NO_TEXT, final (not retried again)
    const r = await retryRoute.POST(jsonReq("POST", `/api/v1/stores/${store.id}/documents/${id}/retry`, {}), ctx({ storeId: store.id, documentId: id }));
    expect(r.status).toBe(200);
    expect(await getDb().outboxJob.count({ where: { aggregateId: id } })).toBe(2);
    await runWorker();
    doc = await getDb().document.findUniqueOrThrow({ where: { id } });
    expect(doc).toMatchObject({ status: "FAILED", lastError: "NO_TEXT" });

    {
      const m = await manualRoute.POST(jsonReq("POST", `/api/v1/stores/${store.id}/documents/${id}/manual`, {}), ctx({ storeId: store.id, documentId: id }));
      expect(m.status).toBe(200);
      const manual = (await m.json()).data;
      expect(manual).toMatchObject({ status: "NEEDS_REVIEW", draft: { provider: "manual", status: "DRAFT" } });
      // the person types the line next to the image
      const save = await draftRoute.PATCH(
        jsonReq("PATCH", `/api/v1/stores/${store.id}/documents/${id}/draft`, {
          supplierName: "NPP Synthetic",
          invoiceNumber: "TAY-1",
          documentDate: "2026-12-20",
          totalMinor: "360000",
          shippingFeeMinor: null,
          lines: [{ sourceIndex: null, rawName: "Coca thùng", productId: coca.id, qty: 2, unit: "thùng", unitsPerUnit: 24, unitCostMinor: "180000", lineTotalMinor: "360000", include: true }],
        }, manual.draft.version),
        ctx({ storeId: store.id, documentId: id }),
      );
      expect(save.status).toBe(200);
      const saved = (await save.json()).data;
      expect(saved.draft.data.lines[0]).toMatchObject({ evidence: "nhập tay", productId: coca.id });
    }
  }, 120_000);

  it("a scanned PDF without text fails once (not retried) and offers manual entry", async () => {
    const { store } = await storeWithCatalog();
    const { body } = await upload(store.id, makeBlankPdf(), "scan.pdf");
    expect(await runWorker()).toEqual(["failed"]);
    expect(await getDb().document.findUniqueOrThrow({ where: { id: body.data.id } })).toMatchObject({ status: "FAILED", lastError: "PDF_NO_TEXT" });
  });

  it("a document discarded during OCR stays discarded", async () => {
    const { store } = await storeWithCatalog();
    const { body } = await upload(store.id, makeTextPdf(SYNTHETIC_INVOICE_LINES), "d.pdf");
    const d = await discardRoute.POST(jsonReq("POST", `/api/v1/stores/${store.id}/documents/${body.data.id}/discard`, {}), ctx({ storeId: store.id, documentId: body.data.id }));
    expect(d.status).toBe(200);
    expect(await runWorker()).toEqual(["skipped"]);
    expect(await getDb().document.findUniqueOrThrow({ where: { id: body.data.id } })).toMatchObject({ status: "DISCARDED" });
    expect(await getDb().extractionDraft.count({ where: { documentId: body.data.id } })).toBe(0);
  });
});

describe("concurrency", () => {
  it("two reviewers confirming at once write stock once", async () => {
    const { store, owner, coca } = await storeWithCatalog();
    const manager = await addMemberDirect(store.id, "MANAGER");
    const { body } = await upload(store.id, makeTextPdf(SYNTHETIC_INVOICE_LINES), "e.pdf");
    await runWorker();
    const a1 = await requireStoreAccess(owner, store.id, "extraction.confirm");
    const a2 = await requireStoreAccess(manager, store.id, "extraction.confirm");
    const d = await docs.getDocument(a1, body.data.id);
    const p = reviewPayload(d.draft!.data);
    const results = await Promise.allSettled([docs.confirmDocument(a1, d.id, p, d.draft!.version), docs.confirmDocument(a2, d.id, p, d.draft!.version)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await inv.getInventoryItem(a1, coca.id)).onHand).toBe(48);
    expect(await getDb().inventoryMovement.count({ where: { storeId: store.id, sourceId: d.id } })).toBe(3);
  });

  it("two workers never process the same job twice", async () => {
    const { store } = await storeWithCatalog();
    await upload(store.id, makeTextPdf(SYNTHETIC_INVOICE_LINES), "f.pdf");
    const [r1, r2] = await Promise.all([runWorker(), runWorker()]);
    expect([...r1, ...r2].filter((r) => r === "done")).toHaveLength(1);
    expect(await getDb().extractionDraft.count({ where: { storeId: store.id } })).toBe(1);
  });
});

describe("permissions and tenancy", () => {
  it("viewer cannot upload; staff can upload but not confirm; outsiders get 404 for data and file", async () => {
    const { store } = await storeWithCatalog();
    const viewer = await addMemberDirect(store.id, "VIEWER");
    const staff = await addMemberDirect(store.id, "STAFF");
    const outsider = (await makeStore("Elsewhere")).owner;
    const pdf = makeTextPdf(SYNTHETIC_INVOICE_LINES);

    session.actor = viewer;
    expect((await upload(store.id, pdf, "v.pdf")).res.status).toBe(403);

    session.actor = staff;
    const up = await upload(store.id, pdf, "s.pdf");
    expect(up.res.status).toBe(201);
    await runWorker();
    const id = up.body.data.id as string;
    const d = await docs.getDocument(await requireStoreAccess(staff, store.id, "inventory.read"), id);
    const confirm = await confirmRoute.POST(jsonReq("POST", `/api/v1/stores/${store.id}/documents/${id}/confirm`, reviewPayload(d.draft!.data), d.draft!.version), ctx({ storeId: store.id, documentId: id }));
    expect(confirm.status).toBe(403);

    // viewer may look at the document and its file
    session.actor = viewer;
    const f = await fileRoute.GET(getReq(`/api/v1/stores/${store.id}/documents/${id}/file`), ctx({ storeId: store.id, documentId: id }));
    expect(f.status).toBe(200);
    expect(f.headers.get("content-type")).toBe("application/pdf");
    expect(f.headers.get("cache-control")).toBe("private, no-store");
    expect(f.headers.get("x-content-type-options")).toBe("nosniff");
    expect(Buffer.from(await f.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-");

    session.actor = outsider;
    expect((await fileRoute.GET(getReq(`/api/v1/stores/${store.id}/documents/${id}/file`), ctx({ storeId: store.id, documentId: id }))).status).toBe(404);
    expect((await docRoute.GET(getReq(`/api/v1/stores/${store.id}/documents/${id}`), ctx({ storeId: store.id, documentId: id }))).status).toBe(404);
    // the outsider's own store id with this document id: still not found
    const own = (await getDb().membership.findFirstOrThrow({ where: { userId: outsider.userId } })).storeId;
    expect((await fileRoute.GET(getReq(`/api/v1/stores/${own}/documents/${id}/file`), ctx({ storeId: own, documentId: id }))).status).toBe(404);

    session.actor = null;
    expect((await fileRoute.GET(getReq(`/api/v1/stores/${store.id}/documents/${id}/file`), ctx({ storeId: store.id, documentId: id }))).status).toBe(401);
  });

  it("rejects cross-site uploads (CSRF)", async () => {
    const { store } = await storeWithCatalog();
    const form = new FormData();
    form.set("file", new File([new Uint8Array(makeTextPdf(["x"]))], "x.pdf"));
    const res = await uploadRoute.POST(new Request(`${ORIGIN}/api/v1/stores/${store.id}/documents`, { method: "POST", headers: { origin: "https://evil.example" }, body: form }), ctx({ storeId: store.id }));
    expect(res.status).toBe(403);
  });
});
