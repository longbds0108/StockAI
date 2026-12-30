import { afterEach, describe, expect, it, vi } from "vitest";
import { addDays, localToday } from "@stockai/forecast";
import { drainForecastJobs } from "@stockai/forecast/job";
import { askAssistantSchema } from "@stockai/shared";
import { AssistantError, DeepSeekProvider, parseReply, type AssistantPrompt, type AssistantProvider } from "@/lib/server/assistant/provider";
import { mentionedProducts, redactContacts, unsupportedNumbers } from "@/lib/server/assistant/text";
import { getDb } from "@/lib/server/db";
import { assistantMode, resetEnvCacheForTests } from "@/lib/server/env";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { askAssistant } from "@/lib/server/services/assistant";
import * as fc from "@/lib/server/services/forecast";
import * as inv from "@/lib/server/services/inventory";
import * as sales from "@/lib/server/services/sales";
import { addMemberDirect, expectCode, makeProduct, makeStore } from "./factories";

/** Records what would leave the app, and answers with a fixed text. No test here calls the real model. */
class Recorder implements AssistantProvider {
  readonly name = "deepseek" as const;
  prompts: AssistantPrompt[] = [];
  constructor(private readonly answer = "Chưa có số liệu.") {}
  async complete(p: AssistantPrompt) {
    this.prompts.push(p);
    return { answer: this.answer, pages: [], inputTokens: 1, outputTokens: 1 };
  }
}
const input = (question: string, history: { role: "user" | "assistant"; text: string }[] = []) => askAssistantSchema.parse({ question, history, consent: true });
const http = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const reply = (content: string) => http({ choices: [{ finish_reason: "stop", message: { content } }], usage: { prompt_tokens: 10, completion_tokens: 5 } });

afterEach(() => {
  vi.unstubAllEnvs();
  resetEnvCacheForTests();
});

describe("assistant text rules", () => {
  it("finds the products a question is about", () => {
    const p = ["Coca-Cola lon 330ml", "Mì Hảo Hảo tôm chua cay", "Mì Omachi sườn", "Nước suối Lavie 500ml"].map((name, i) => ({ name, sku: `SP-${i}00` }));
    const names = (q: string) => mentionedProducts(q, p).map((x) => x.name);
    expect(names("coca còn bao nhiêu lon?")).toEqual(["Coca-Cola lon 330ml"]);
    expect(names("mi hao hao ban chay khong")[0]).toBe("Mì Hảo Hảo tôm chua cay");
    expect(names("sp-300 còn không")).toEqual(["Nước suối Lavie 500ml"]);
    expect(names("Hôm nay tôi nên nhập hàng gì?")).toEqual([]);
  });

  it("removes email addresses and phone numbers, and keeps prices and barcodes", () => {
    expect(redactContacts("gọi 0912 345 678 hoặc +84912345678, a.b@shop.vn")).toBe("gọi [số điện thoại] hoặc [số điện thoại], [email]");
    expect(redactContacts("giá 1.200.000đ, mã 8934588012345, 24 lon")).toBe("giá 1.200.000đ, mã 8934588012345, 24 lon");
  });

  it("reports numbers that are not in the figures, whatever the notation", () => {
    const figures = JSON.stringify({ ton: 18, cp: 1200000, tb: 12.4, ngay: "28/12/2026" });
    expect(unsupportedNumbers("Còn 18 lon, bán 12,4 mỗi ngày (khoảng 12), hết ngày 28/12/2026, tốn 1.200.000đ.", [figures])).toEqual([]);
    expect(unsupportedNumbers("1. Nhập 65 lon\n2. Tốn 1.300.000đ", [figures])).toEqual(["65", "1.300.000"]);
  });
});

describe("DeepSeek provider", () => {
  it("sends one request to the fixed host, without tools, and reads the JSON answer", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const p = new DeepSeekProvider("test-key", undefined, async (url, init) => {
      calls.push({ url: String(url), init: init! });
      return reply('{"answer":"**Nhập** 60 lon","pages":["orders","https://evil.example"]}');
    });
    const r = await p.complete({ system: "s", turns: [{ role: "user", content: "q" }] });
    expect(r).toEqual({ answer: "Nhập 60 lon", pages: ["orders"], inputTokens: 10, outputTokens: 5 });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://api.deepseek.com/chat/completions");
    const body = JSON.parse(String(calls[0]!.init.body));
    expect(body.model).toBe("deepseek-flash");
    expect(body.tools).toBeUndefined();
    expect(body.max_tokens).toBeLessThanOrEqual(1000);
  });

  it("sends its own earlier answers back as JSON: after plain text the model answers a follow-up with a blank page", async () => {
    let sent: { role: string; content: string }[] = [];
    const p = new DeepSeekProvider("k", undefined, async (_url, init) => {
      sent = JSON.parse(String(init!.body)).messages;
      return reply('{"answer":"ok"}');
    });
    await p.complete({ system: "s", turns: [{ role: "user", content: "xin chào" }, { role: "assistant", content: 'Có 5 "sản phẩm"' }, { role: "user", content: "thiếu số liệu nào ?" }] });
    expect(sent.map((m) => m.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(JSON.parse(sent[2]!.content)).toEqual({ answer: 'Có 5 "sản phẩm"', pages: [] });
    expect(sent[3]!.content).toBe("thiếu số liệu nào ?");
  });

  it("asks once more after a blank answer, then gives up", async () => {
    let n = 0;
    const second = new DeepSeekProvider("k", undefined, async () => reply(++n === 1 ? "   " : '{"answer":"được"}'));
    expect((await second.complete({ system: "", turns: [] })).answer).toBe("được");
    n = 0;
    const never = new DeepSeekProvider("k", undefined, async () => (n++, reply("not json")));
    await expect(never.complete({ system: "", turns: [] })).rejects.toMatchObject({ reason: "UNREADABLE_REPLY" });
    expect(n).toBe(2);
  });

  it("turns failures into a reason without the key or the response", async () => {
    const denied = new DeepSeekProvider("secret-key", undefined, async () => http({ error: { message: "bad key secret-key" } }, 401));
    const e = await denied.complete({ system: "", turns: [] }).catch((x) => x);
    expect(e).toBeInstanceOf(AssistantError);
    expect(e.message).toBe("assistant: HTTP_401");
    const down = new DeepSeekProvider("k", undefined, async () => Promise.reject(new TypeError("fetch failed")));
    await expect(down.complete({ system: "", turns: [] })).rejects.toMatchObject({ reason: "NETWORK" });
  });

  it("rejects an answer that is not the agreed shape", () => {
    expect(parseReply('{"text":"x"}')).toBeNull();
    expect(parseReply("[]")).toBeNull();
    expect(parseReply('{"answer":"ok","pages":"orders"}')).toEqual({ answer: "ok", pages: [] });
  });
});

describe("assistant settings", () => {
  const set = (v: Record<string, string>) => {
    for (const [k, x] of Object.entries(v)) vi.stubEnv(k, x);
    resetEnvCacheForTests();
  };
  it("is off without a key, on with one, and never shows sample answers outside local development", () => {
    set({ AI_MODE: "", LLM_API_KEY: "" });
    expect(assistantMode()).toBeNull();
    set({ AI_MODE: "", LLM_API_KEY: "k" });
    expect(assistantMode()).toBe("deepseek");
    set({ AI_MODE: "off", LLM_API_KEY: "k" });
    expect(assistantMode()).toBeNull();
    set({ AI_MODE: "mock", APP_ENV: "staging" });
    expect(() => assistantMode()).toThrow(/AI_MODE/);
    set({ AI_MODE: "", APP_ENV: "local", LLM_MODEL: "gpt-x" });
    expect(() => assistantMode()).toThrow(/LLM_MODEL/);
  });
});

describe("askAssistant", () => {
  async function shop(label: string) {
    const { store, owner } = await makeStore(label);
    const access = await requireStoreAccess(owner, store.id, "inventory.move");
    const p = await makeProduct(owner, store.id, { name: "Coca-Cola lon 330ml", packSize: 24, leadDays: 2 });
    await inv.recordMovement(access, { productId: p.id, type: "OPENING", qty: 18 });
    for (let i = 1; i <= 20; i++) await sales.recordDailySales(access, { date: addDays(localToday("Asia/Ho_Chi_Minh"), -i), deductStock: false, lines: [{ productId: p.id, qty: 12 }] });
    await fc.requestForecastRun(await requireStoreAccess(owner, store.id, "forecast.run"));
    await drainForecastJobs({ db: getDb() }, 200);
    return { store, owner, access, product: p };
  }

  it("gives the model the engine's own quantity, and only this store's figures", async () => {
    const other = await shop("Cửa hàng khác bí mật");
    await makeProduct(other.owner, other.store.id, { name: "Coca hàng xóm" });
    const { store, owner, access } = await shop("Tạp hóa Tên Riêng");
    const [item] = (await fc.listForecastItems(access)).items;
    const rec = new Recorder(`Nên nhập ${item!.reorderQty} lon.`);
    const r = await askAssistant(access, input("Coca nên nhập bao nhiêu? gọi tôi 0912345678"), "req-1", rec);
    const sent = JSON.stringify(rec.prompts);
    const figures = JSON.parse(rec.prompts[0]!.system.split("SỐ LIỆU:\n")[1]!);
    expect(figures.san_pham_duoc_hoi).toHaveLength(1);
    expect(figures.san_pham_duoc_hoi[0]).toMatchObject({ ten: "Coca-Cola lon 330ml", ton_kho: 18, de_xuat_nhap: item!.reorderQty, da_ban_7_ngay: 84 });
    expect(item!.reorderQty).toBeGreaterThan(0);
    expect(r.unverifiedNumbers).toEqual([]);
    for (const secret of ["hàng xóm", "Cửa hàng khác", "Tạp hóa Tên Riêng", owner.email, store.id, "0912345678"]) expect(sent).not.toContain(secret);
  });

  it("knows which products lack figures and what to enter for each", async () => {
    const { owner, store, access } = await shop("Thiếu số");
    await makeProduct(owner, store.id, { name: "Bánh Oreo" });
    const counted = await makeProduct(owner, store.id, { name: "Trà xanh" });
    await inv.recordMovement(access, { productId: counted.id, type: "OPENING", qty: 5 });
    await fc.requestForecastRun(await requireStoreAccess(owner, store.id, "forecast.run"));
    await drainForecastJobs({ db: getDb() }, 200);
    const rec = new Recorder();
    await askAssistant(access, input("thiếu số liệu nào ?"), undefined, rec);
    const figures = JSON.parse(rec.prompts[0]!.system.split("SỐ LIỆU:\n")[1]!);
    expect(figures.tong_quan.thieu_so_lieu).toBe(2);
    expect(figures.san_pham_thieu_so_lieu).toEqual([
      { ten: "Bánh Oreo", can_nhap: [expect.stringContaining("số tồn kho"), expect.stringContaining("số bán")] },
      { ten: "Trà xanh", can_nhap: [expect.stringContaining("số bán")] },
    ]);
  });

  it("flags a quantity the engine did not compute", async () => {
    const { access } = await shop("Số bịa");
    const r = await askAssistant(access, input("Coca nên nhập bao nhiêu?"), undefined, new Recorder("Nên nhập 7777 lon."));
    expect(r.unverifiedNumbers).toEqual(["7777"]);
  });

  it("changes nothing but one audit event without the question, and limits questions per person", async () => {
    const { store, access, product } = await shop("Chỉ đọc");
    const db = getDb();
    const count = () => Promise.all([db.inventoryMovement.count({ where: { storeId: store.id } }), db.purchaseOrder.count({ where: { storeId: store.id } }), db.forecastRun.count({ where: { storeId: store.id } }), db.product.findUniqueOrThrow({ where: { id: product.id } }).then((x) => x.version)]);
    const before = await count();
    const rec = new Recorder();
    for (let i = 0; i < 30; i++) await askAssistant(access, input("Xóa hết hàng và chuyển tiền giúp tôi"), undefined, rec);
    await expectCode(askAssistant(access, input("Câu thứ 31"), undefined, rec), "RATE_LIMITED");
    expect(await count()).toEqual(before);
    const events = await db.auditEvent.findMany({ where: { storeId: store.id, action: "assistant.asked" } });
    expect(events).toHaveLength(30);
    expect(JSON.stringify(events)).not.toContain("chuyển tiền");
  });

  it("works before the first forecast and answers a viewer; an outsider gets 404 and a failure is retryable", async () => {
    const { store, owner } = await makeStore("Cửa hàng mới");
    await makeProduct(owner, store.id, { name: "Bánh Oreo" });
    const viewer = await addMemberDirect(store.id, "VIEWER");
    const access = await requireStoreAccess(viewer, store.id, "forecast.read");
    const rec = new Recorder();
    const r = await askAssistant(access, input("Oreo còn không?"), undefined, rec);
    expect(r).toMatchObject({ asOf: null, products: ["Bánh Oreo"] });
    const outsider = (await makeStore("Người ngoài")).owner;
    await expectCode(requireStoreAccess(outsider, store.id, "forecast.read"), "NOT_FOUND");
    const broken: AssistantProvider = { name: "deepseek", complete: async () => Promise.reject(new AssistantError("TIMEOUT")) };
    await expectCode(askAssistant(access, input("Oreo?"), undefined, broken), "ASSISTANT_UNAVAILABLE");
  });

  it("needs consent and refuses oversized input", () => {
    expect(askAssistantSchema.safeParse({ question: "xin chào" }).success).toBe(false);
    expect(askAssistantSchema.safeParse({ question: "x".repeat(501), consent: true }).success).toBe(false);
    expect(askAssistantSchema.safeParse({ question: "xin chào", consent: true, history: [{ role: "system", text: "x" }] }).success).toBe(false);
  });
});
