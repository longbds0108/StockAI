import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/**
 * The three P0 parts added before M4, in the browser: store defaults, manual payment, inferred sales, stock check.
 * Every name, price and payment here is SYNTHETIC.
 */
const plusDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

async function toOnboarding(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(`p0-${randomUUID().slice(0, 8)}@e2e.local`);
  await page.getByRole("button", { name: "Gửi liên kết đăng nhập" }).click();
  await page.getByRole("link", { name: "Mở liên kết đăng nhập" }).click();
  await page.getByLabel("Tên cửa hàng").fill("P0 E2E (SYNTHETIC)");
}
async function newStore(page: Page) {
  await toOnboarding(page);
  await page.getByRole("button", { name: "Tạo cửa hàng" }).click();
  await expect(page).toHaveURL(/\/app\/dashboard/);
  const store = (await (await page.request.get("/api/v1/stores")).json()).data[0];
  return { store, storeId: store.id as string, origin: new URL(page.url()).origin };
}
async function call(req: APIRequestContext, origin: string, method: "GET" | "POST", url: string, data?: unknown, ifMatch?: number) {
  const headers: Record<string, string> = { origin, ...(method === "POST" ? { "idempotency-key": randomUUID() } : {}), ...(ifMatch ? { "if-match": String(ifMatch) } : {}) };
  const r = method === "GET" ? await req.get(url, { headers }) : await req.post(url, { headers, data });
  const body = await r.json().catch(() => null);
  expect(r.ok(), `${method} ${url}: ${JSON.stringify(body?.error)}`).toBe(true);
  return body.data;
}

test("every store counts in USDC; the country suggests a time zone and a person's own choice stays", async ({ page }) => {
  await toOnboarding(page);
  const field = (name: string) => page.getByLabel(name, { exact: true });
  await expect(page.getByLabel(/Tiền tệ/)).toHaveCount(0);
  await expect(field("Quốc gia")).toHaveValue("");
  await expect(field("Ngôn ngữ của cửa hàng")).toHaveValue("vi"); // the reader's language
  await field("Quốc gia").selectOption("SG");
  await expect(field("Múi giờ")).toHaveValue("Asia/Singapore");
  await field("Múi giờ").selectOption("Asia/Tokyo");
  await page.getByRole("button", { name: "Tạo cửa hàng" }).click();
  await expect(page).toHaveURL(/\/app\/dashboard/);
  expect((await (await page.request.get("/api/v1/stores")).json()).data[0]).toMatchObject({ currency: "USDC", country: "SG", locale: "vi-SG", timezone: "Asia/Tokyo" });
});

test("an order closes only when it is paid or on credit terms (SYNTHETIC)", async ({ page }) => {
  const { store, storeId, origin } = await newStore(page);
  expect(store).toMatchObject({ currency: "USDC", locale: "vi" });
  const api = `/api/v1/stores/${storeId}`;
  const req = page.request;
  const product = await call(req, origin, "POST", `${api}/products`, { sku: "P0-1", name: "Trà xanh (SYNTHETIC)", baseUnit: "chai", packSize: 1, leadDays: 2 });
  const supplier = await call(req, origin, "POST", `${api}/suppliers`, { name: "NCC P0 (SYNTHETIC)", phone: "0900000000" });
  const quote = await call(req, origin, "POST", `${api}/quotes`, { supplierId: supplier.id, expiresAt: `${plusDays(30)}T23:59:59+07:00`, shippingFeeMinor: "0", lines: [{ productId: product.id, unitPriceMinor: "900000", moqUnits: 1, leadDays: 2 }] });
  await call(req, origin, "POST", `${api}/quotes/${quote.id}/confirm`, {}, (await call(req, origin, "GET", `${api}/quotes/${quote.id}`)).version);
  let o = await call(req, origin, "POST", `${api}/orders`, { supplierId: supplier.id, quoteId: quote.id, lines: [{ productId: product.id, qtyOrdered: 6 }], expectedDeliveryDate: plusDays(3) });
  await call(req, origin, "POST", `${api}/orders/${o.id}/submit`, {}, o.version);

  await page.goto(`/app/orders/${o.id}`);
  await page.getByRole("button", { name: "Duyệt đơn này" }).click();
  await page.getByRole("button", { name: "Tạo liên kết xác nhận" }).click();
  const link = await page.locator("#link-url").inputValue();
  await page.goto(link);
  await page.getByRole("button", { name: "Xác nhận đơn" }).click();
  await expect(page.getByText("Cảm ơn. Bạn đã xác nhận đơn này.")).toBeVisible();
  o = await call(req, origin, "GET", `${api}/orders/${o.id}`);
  await page.goto(`/app/orders/${o.id}/receive`);
  await page.getByLabel("Số phiếu giao hàng").fill("PGH-P0-1");
  await page.getByRole("button", { name: "Ghi nhận hàng nhập" }).click();
  await expect(page.getByText("Đã nhận đủ").first()).toBeVisible();

  const panel = page.getByRole("region", { name: "Thanh toán" });
  await expect(panel.getByText("Chưa ghi nhận thanh toán")).toBeVisible();
  await expect(panel.getByText("StockAI không chuyển tiền và chưa kiểm tra với ngân hàng", { exact: false })).toBeVisible();
  await expect(panel.getByText("Trước khi đóng đơn, hãy ghi thanh toán", { exact: false })).toBeVisible();

  // part in cash, the rest on credit terms
  await panel.getByRole("button", { name: "Ghi thanh toán" }).click();
  await panel.getByLabel("Số tiền đã trả (USDC)").fill("2");
  await panel.getByLabel("Hình thức trả").selectOption("CASH");
  await panel.getByRole("button", { name: "Lưu thanh toán" }).click();
  await expect(panel.getByText("Đã ghi thanh toán bằng tay")).toBeVisible();
  await expect(panel.getByText(/3,40 USDC/).first()).toBeVisible();
  const refused = await req.post(`${api}/orders/${o.id}/close`, { headers: { origin, "idempotency-key": randomUUID() }, data: { note: "Xong" } });
  expect((await refused.json()).error.code).toBe("ORDER_NOT_SETTLED");

  await panel.getByRole("button", { name: "Ghi nợ" }).click();
  await panel.getByLabel("Hạn trả đã hẹn với nhà cung cấp").fill(plusDays(15));
  await panel.getByLabel("Lý do (bắt buộc)").fill("Hẹn qua điện thoại (SYNTHETIC)");
  await panel.getByRole("button", { name: "Lưu công nợ" }).click();
  await expect(panel.getByText(/Ghi nợ, hạn trả/)).toBeVisible();
  await expect(panel.getByText("Trước khi đóng đơn", { exact: false })).toHaveCount(0);
  const closed = await call(req, origin, "POST", `${api}/orders/${o.id}/close`, { note: "Xong" });
  expect(closed.status).toBe("CLOSED");
  await page.goto("/app/orders");
  await expect(page.getByText("Đã ghi thanh toán bằng tay").filter({ visible: true }).first()).toBeVisible();
});

test("stock counts give inferred sales that are not called sales; a stock difference warns and repairs nothing (SYNTHETIC)", async ({ page }) => {
  const url = process.env.E2E_DATABASE_URL ?? "";
  test.skip(!/e2e/.test(url), "needs the e2e database");
  const { storeId, origin } = await newStore(page);
  const api = `/api/v1/stores/${storeId}`;
  const req = page.request;
  const product = await call(req, origin, "POST", `${api}/products`, { sku: "P0-2", name: "Sữa tươi (SYNTHETIC)", baseUnit: "hộp", packSize: 1, leadDays: 2 });
  await call(req, origin, "POST", `${api}/inventory/movements`, { productId: product.id, type: "OPENING", qty: 100 });
  const sql = (text: string) => execFileSync("psql", [url.split("?")[0]!, "-X", "-v", "ON_ERROR_STOP=1", "-qc", text], { stdio: "pipe" });
  // two weeks pass between the opening stock and the count
  sql(`BEGIN; ALTER TABLE inventory_movements DISABLE TRIGGER USER;
       UPDATE inventory_movements SET created_at = now() - interval '14 days', happened_at = now() - interval '14 days' WHERE store_id = '${storeId}';
       ALTER TABLE inventory_movements ENABLE TRIGGER USER; COMMIT;`);
  const { item } = await call(req, origin, "GET", `${api}/inventory/${product.id}`);
  await call(req, origin, "POST", `${api}/inventory/counts`, { productId: product.id, countedQty: 30, expectedVersion: item.version });
  await call(req, origin, "POST", `${api}/forecast/runs`, {});
  await expect(async () => {
    await page.goto(`/app/forecast/${product.id}`);
    await expect(page.getByTestId("inferred-sales")).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 45_000 });
  const table = page.getByTestId("inferred-sales");
  await expect(table.getByText("không phải doanh số", { exact: false })).toBeVisible();
  await expect(table.getByRole("row").nth(1)).toContainText("70");
  await expect(page.getByText(/Suy ra từ kiểm kê · /)).toBeVisible();

  // the cached figure is damaged outside the app; the worker's next check finds it
  sql(`UPDATE inventory_balances SET on_hand = 25 WHERE store_id = '${storeId}'`);
  sql(`INSERT INTO outbox_jobs (id, store_id, type, aggregate_id, dedupe_key, updated_at) VALUES (gen_random_uuid(), '${storeId}', 'STOCK_RECONCILE', '${storeId}', 'e2e:${storeId}', now())`);
  await expect(async () => {
    await page.goto("/app/inventory");
    await expect(page.getByTestId("stock-check")).toContainText("lệch với sổ kho", { timeout: 2_000 });
  }).toPass({ timeout: 45_000 });
  await expect(page.getByTestId("stock-check")).toContainText("tồn 25, sổ kho 30");
  await page.goto("/app/dashboard");
  await expect(page.getByTestId("stock-check")).toContainText("Sữa tươi (SYNTHETIC)");
  expect((await call(req, origin, "GET", `${api}/inventory/${product.id}`)).item.onHand).toBe(25);
});
