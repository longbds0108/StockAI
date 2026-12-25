import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/**
 * M2 end to end. All sales here are SYNTHETIC (generated in this file, labelled as such in the test names),
 * entered through the real API, and computed by the real worker.
 */

const ymd = (daysFromToday: number) => new Date(Date.now() + daysFromToday * 86_400_000).toISOString().slice(0, 10);

async function newStore(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(`fc-${randomUUID().slice(0, 8)}@e2e.local`);
  await page.getByRole("button", { name: "Gửi liên kết đăng nhập" }).click();
  await page.getByRole("link", { name: "Mở liên kết đăng nhập" }).click();
  await page.getByLabel("Tên cửa hàng").fill("Dự báo E2E");
  await page.getByLabel("Quốc gia").selectOption("VN");
  await page.getByLabel("Tiền tệ của cửa hàng").selectOption("VND");
  await page.getByRole("button", { name: "Tạo cửa hàng" }).click();
  await expect(page).toHaveURL(/\/app\/dashboard/);
  const storeId = (await (await page.request.get("/api/v1/stores")).json()).data[0].id as string;
  return { storeId, origin: new URL(page.url()).origin };
}

async function post(req: APIRequestContext, origin: string, url: string, data: unknown) {
  return req.post(url, { headers: { origin, "idempotency-key": randomUUID() }, data });
}

/** Ask for a run that starts after the seeding. A run queued earlier (by the daily schedule) may have read less data. */
async function freshRun(req: APIRequestContext, origin: string, storeId: string) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await post(req, origin, `/api/v1/stores/${storeId}/forecast/runs`, {});
    expect(r.status()).toBe(202);
    const { data } = await r.json();
    if (!data.reused) return data.runId as string;
    await waitDone(req, storeId, data.runId);
  }
  throw new Error("could not start a fresh run");
}

async function waitDone(req: APIRequestContext, storeId: string, runId: string) {
  await expect
    .poll(async () => (await (await req.get(`/api/v1/stores/${storeId}/forecast/runs/${runId}`)).json()).data.status, { timeout: 60_000, intervals: [500] })
    .toMatch(/DONE|FAILED/);
  const st = await (await req.get(`/api/v1/stores/${storeId}/forecast/runs/${runId}`)).json();
  expect(st.data.status).toBe("DONE");
}

test("forecast: synthetic sales → worker run → overview, risk, recommendations, product detail, settings", async ({ page }) => {
  const { storeId, origin } = await newStore(page);
  const req = page.request;

  // three products: one with 21 days of sales, one with only an owner estimate, one with nothing
  const mk = async (sku: string, name: string, extra: Record<string, unknown> = {}) => {
    const r = await post(req, origin, `/api/v1/stores/${storeId}/products`, { sku, name, baseUnit: "lon", packSize: 24, leadDays: 3, ...extra });
    expect(r.status()).toBe(201);
    return (await r.json()).data.id as string;
  };
  const stocked = await mk("COCA-330", "Coca-Cola lon 330ml (SYNTHETIC)");
  const estimated = await mk("HH-01", "Mì ước lượng (SYNTHETIC)", { estimatedDailySales: "5" });
  const empty = await mk("AQ-500", "Nước chưa có số liệu (SYNTHETIC)");

  // SYNTHETIC: 21 days of deterministic sales, ending yesterday
  for (let d = -21; d <= -1; d++) {
    const qty = 8 + ((d * 7 + 50) % 7);
    const r = await post(req, origin, `/api/v1/stores/${storeId}/sales/daily`, { date: ymd(d), deductStock: false, lines: [{ productId: stocked, qty }] });
    expect(r.status(), `sales ${ymd(d)}`).toBeLessThan(300);
  }
  // stock count for the stocked product (no balance yet → expectedVersion 0)
  const count = await post(req, origin, `/api/v1/stores/${storeId}/inventory/counts`, { productId: stocked, countedQty: 40, expectedVersion: 0 });
  expect(count.status()).toBeLessThan(300);

  const runId = await freshRun(req, origin, storeId);
  await waitDone(req, storeId, runId);

  // overview: real counts, honest subtitle, demo label because this store is synthetic-data only in tests
  await page.goto("/app/forecast");
  await expect(page.getByRole("heading", { name: "Dự báo nhu cầu" })).toBeVisible();
  await expect(page.getByText("Sản phẩm đã tính")).toBeVisible();
  await expect(page.getByText("Nhu cầu dự kiến (toàn cửa hàng)")).toBeVisible();
  await expectNoHorizontalScroll(page);

  // the manual button queues a run and returns to idle when the worker finishes it
  const button = page.getByRole("button", { name: "Tính lại dự báo" });
  const [queued] = await Promise.all([
    page.waitForResponse((res) => res.request().method() === "POST" && res.url().endsWith(`/forecast/runs`)),
    button.click(),
  ]);
  await waitDone(req, storeId, (await queued.json()).data.runId as string);
  await expect(button).toBeEnabled({ timeout: 30_000 });

  // risk page lists the stocked product under a risk group
  await page.goto("/app/forecast/risk");
  await expect(page.getByRole("heading", { name: "Rủi ro tồn kho" })).toBeVisible();
  const stockedLink = page.getByRole("link", { name: "Coca-Cola lon 330ml (SYNTHETIC)" }).first();
  await expect(stockedLink).toBeVisible();
  await expectNoHorizontalScroll(page);

  // product detail: history and forecast chart, honest backtest section, explanation with data used
  await stockedLink.click();
  await expect(page).toHaveURL(new RegExp(`/app/forecast/${stocked}$`));
  await expect(page.getByRole("img", { name: /Biểu đồ số bán theo ngày/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Độ chính xác từ kiểm thử lùi" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Vì sao có đề xuất này" })).toBeVisible();
  await expect(page.getByText("Chưa có đơn giá", { exact: true })).toBeVisible();
  await expectNoHorizontalScroll(page);

  // save MOQ and review cycle; If-Match keeps the write safe, the page confirms it
  await page.getByLabel("Số lượng nhập tối thiểu (để trống nếu không có)").fill("24");
  await page.getByLabel("Chu kỳ nhập (ngày)").fill("14");
  await page.getByRole("button", { name: "Lưu thiết lập" }).click();
  await expect(page.getByText("Đã lưu. Bấm “Tính lại dự báo” để áp dụng vào đề xuất.")).toBeVisible();

  // cold start: an owner estimate is labelled as an estimate, with low confidence, never as sales history
  await page.goto(`/app/forecast/${estimated}`);
  await expect(page.getByText("Từ ước lượng bạn nhập").first()).toBeVisible();
  await expect(page.locator(".badge", { hasText: "Độ tin cậy thấp" })).toBeVisible();

  // no sales and no estimate: no invented number, a clear request for input
  await page.goto(`/app/forecast/${empty}`);
  await expect(page.getByText("Chưa có dự báo cho sản phẩm này")).toBeVisible();
  await expect(page.getByText("StockAI không tự đoán số bán")).toBeVisible();

  // recommendations page renders (list may be empty depending on the synthetic numbers; never invented)
  await page.goto("/app/forecast/recommendations");
  await expect(page.getByRole("heading", { name: "Đề xuất nhập hàng" })).toBeVisible();
  await expectNoHorizontalScroll(page);
});

test("forecast: an unknown product id is 404 for the page and the API", async ({ page }) => {
  const { storeId } = await newStore(page);
  // a UUID that belongs to no product: same answer as another store's product, so no existence leak
  const unknown = randomUUID();
  // the page shows the app's not-found state (Next may already have sent 200 headers before the check)
  await page.goto(`/app/forecast/${unknown}`);
  await expect(page.getByText("Không tìm thấy", { exact: true })).toBeVisible();
  const api = await page.request.get(`/api/v1/stores/${storeId}/forecast/products/${unknown}`);
  expect(api.status()).toBe(404);
});

/** Mobile check: the page must not scroll sideways. Runs in both the desktop and mobile projects. */
async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, "horizontal overflow in px").toBeLessThanOrEqual(1);
}
