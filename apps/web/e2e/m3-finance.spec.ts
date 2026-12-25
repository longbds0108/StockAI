import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

/**
 * Revenue, stock value and gross profit (M3.2 hardening) through the real pages. Products and amounts are SYNTHETIC.
 * What is not known must read "not enough data", never 0; what is entered must give the exact figures.
 */
async function newStore(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(`fin-${randomUUID().slice(0, 8)}@e2e.local`);
  await page.getByRole("button", { name: "Gửi liên kết đăng nhập" }).click();
  await page.getByRole("link", { name: "Mở liên kết đăng nhập" }).click();
  await page.getByLabel("Tên cửa hàng").fill("Tài chính E2E");
  await page.getByLabel("Quốc gia").selectOption("VN");
  await page.getByLabel("Tiền tệ của cửa hàng").selectOption("VND");
  await page.getByRole("button", { name: "Tạo cửa hàng" }).click();
  await expect(page).toHaveURL(/\/app\/dashboard/);
  const storeId = (await (await page.request.get("/api/v1/stores")).json()).data[0].id as string;
  const origin = new URL(page.url()).origin;
  const post = async (path: string, data: unknown) => {
    const r = await page.request.post(`/api/v1/stores/${storeId}/${path}`, { headers: { origin, "idempotency-key": randomUUID() }, data });
    expect(r.status(), await r.text()).toBeLessThan(300);
    return (await r.json()).data;
  };
  const products = async () => (await (await page.request.get(`/api/v1/stores/${storeId}/products`)).json()).data as { id: string; sku: string; version: number }[];
  return { storeId, origin, post, products };
}

/** the figure on a tile, by its label */
const tile = (page: Page, label: string) => page.locator("main").locator(".app-card").filter({ has: page.getByText(label, { exact: true }) }).first();
const fits = async (page: Page) => {
  const width = page.viewportSize()!.width;
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
};
const shot = (page: Page, name: string) => (process.env.E2E_SHOTS ? page.screenshot({ path: `${process.env.E2E_SHOTS}/${test.info().project.name}-${name}.png`, fullPage: true }) : undefined);

test("revenue, stock value and gross profit: missing data is said, then filled in, then exact", async ({ page }) => {
  test.setTimeout(240_000);
  const { storeId, origin, post, products } = await newStore(page);

  // an empty store: no figure is invented
  await expect(tile(page, "Doanh thu")).toContainText("—");
  await expect(tile(page, "Doanh thu")).toContainText("Chưa ghi bán hàng trong kỳ này");
  await expect(tile(page, "Lợi nhuận gộp")).toContainText("—");
  await page.goto("/app/finance");
  await expect(page.getByText("Chưa ghi bán hàng trong kỳ này")).toBeVisible();
  await fits(page);

  const tea = await post("products", { sku: "TRA-1", name: "Trà thử (SYNTHETIC)", baseUnit: "chai", priceVnd: "15000" });
  await post("products", { sku: "BANH-1", name: "Bánh thử (SYNTHETIC)", baseUnit: "gói" });

  // goods received with what they cost, on the inventory page: 10 for 100,000
  await page.goto("/app/inventory?q=TRA-1");
  await post("inventory/movements", { productId: tea.id, type: "OPENING", qty: 10, amount: { minor: "100000", currency: "VND" } });
  await page.reload();
  await page.getByRole("button", { name: "Ghi nhận" }).filter({ visible: true }).first().click();
  const move = page.getByRole("dialog", { name: "Trà thử (SYNTHETIC)" });
  await move.getByText("Nhập hàng", { exact: true }).click();
  await move.getByLabel(/^Số lượng/).fill("5");
  await move.getByLabel(/Tổng tiền mua số hàng này/).fill("80000");
  await move.getByRole("button", { name: "Ghi nhập hàng" }).click();
  await expect(move).toBeHidden();
  // cakes: in stock, cost unknown
  const cake = (await products()).find((p) => p.sku === "BANH-1")!;
  await post("inventory/movements", { productId: cake.id, type: "OPENING", qty: 8 });

  // average cost: (100,000 + 80,000) / 15 = 12,000
  await page.goto("/app/finance?tab=stock");
  await expect(tile(page, "Giá trị tồn kho")).toContainText("180.000");
  await expect(tile(page, "Giá trị tồn kho")).toContainText("Chưa đủ");
  await expect(page.getByRole("row", { name: /Trà thử/ })).toContainText("12.000");
  await expect(page.getByRole("heading", { name: "1 sản phẩm chưa có giá vốn" })).toBeVisible();
  await shot(page, "stock-incomplete");
  await fits(page);

  // enter the cost of the cakes from an invoice: 24,000 for 8
  await page.getByRole("button", { name: "Nhập giá vốn" }).click();
  const cost = page.getByRole("dialog", { name: "Giá vốn của hàng đang có" });
  await cost.getByLabel("Giá mua").fill("24000");
  await cost.getByLabel(/Cho bao nhiêu đơn vị/).fill("8");
  await cost.getByLabel("Số này lấy từ đâu").fill("Hóa đơn thử 01");
  await cost.getByRole("button", { name: "Lưu giá vốn" }).click();
  await expect(cost).toBeHidden();
  await expect(tile(page, "Giá trị tồn kho")).toContainText("204.000");
  await expect(tile(page, "Giá trị tồn kho")).not.toContainText("Chưa đủ");

  // a day's sales: the shelf price is offered for the tea; the cakes have none
  await page.goto("/app/sales");
  await page.getByRole("button", { name: "Ghi số bán" }).first().click();
  const sales = page.getByRole("dialog", { name: /Ghi/ });
  await sales.getByLabel(/Trà thử/).fill("4");
  await expect(sales.getByLabel(/Giá một đơn vị/).first()).toHaveValue(/15.?000/);
  await sales.getByLabel("Tổng giảm giá").first().fill("5000");
  await sales.getByLabel(/Bánh thử/).fill("2");
  await expect(sales.getByText("1 sản phẩm chưa có giá.", { exact: false })).toBeVisible();
  await shot(page, "sales-drawer");
  await sales.getByRole("button", { name: /Ghi số bán/ }).click();
  await expect(sales).toBeHidden();

  // 4 × 15,000 − 5,000 = 55,000, marked incomplete; no gross profit yet
  await page.goto("/app/finance");
  await expect(tile(page, "Doanh thu")).toContainText("55.000");
  await expect(tile(page, "Doanh thu")).toContainText("Chưa đủ");
  await expect(tile(page, "Lợi nhuận gộp")).toContainText("Chưa đủ dữ liệu");
  await shot(page, "revenue-incomplete");
  await fits(page);
  await page.getByRole("link", { name: "Bổ sung dữ liệu còn thiếu" }).click();
  await page.getByRole("button", { name: "Nhập giá bán" }).click();
  const fill = page.getByRole("dialog", { name: "Giá bán lúc đó" });
  await fill.getByLabel(/^Giá một/).fill("5000");
  await fill.getByRole("button", { name: "Lưu giá bán" }).click();
  await expect(page.getByText("Kỳ này không thiếu dữ liệu")).toBeVisible();

  // revenue 65,000; cost 4 × 12,000 + 2 × 3,000 = 54,000; profit 11,000 = 16.9%
  for (const url of ["/app/finance", "/app/dashboard"]) {
    await page.goto(url);
    await expect(tile(page, "Doanh thu")).toContainText("65.000");
    await expect(tile(page, "Lợi nhuận gộp")).toContainText("11.000");
    await expect(tile(page, "Tỷ suất lợi nhuận gộp")).toContainText("16,9");
    await expect(page.getByRole("img", { name: "Doanh thu mỗi ngày bằng VND" })).toBeVisible();
    await shot(page, url.split("/").pop()!);
    await fits(page);
  }
  // stock left: 11 × 12,000 + 6 × 3,000
  await expect(tile(page, "Giá trị tồn kho")).toContainText("150.000");

  // a new shelf price does not change what was sold
  const { version } = (await products()).find((p) => p.sku === "TRA-1")!;
  const changed = await page.request.patch(`/api/v1/stores/${storeId}/products/${tea.id}`, { headers: { origin, "idempotency-key": randomUUID(), "if-match": String(version) }, data: { priceVnd: "99000" } });
  expect(changed.status()).toBe(200);
  await page.goto("/app/finance?period=today");
  await expect(tile(page, "Doanh thu")).toContainText("65.000");

  // cost history of one product
  await page.goto(`/app/inventory/${tea.id}`);
  await page.getByText("Lịch sử giá vốn").click();
  await expect(page.getByRole("heading", { name: "Giá vốn và giá trị" })).toBeVisible();
  await expect(page.locator("#cost")).toContainText("12.000");
  await shot(page, "cost-history");
  await fits(page);

  // dates that make no sense are refused, not guessed
  await page.goto("/app/finance?from=2026-12-20&to=2026-12-01");
  await expect(page.getByRole("alert").filter({ hasText: "Hãy chọn hai ngày hợp lệ" })).toBeVisible();
});
