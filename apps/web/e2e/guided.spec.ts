import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { enterCode } from "./sign-in";

/** The guided journey for someone who has never seen StockAI. All data is SYNTHETIC; nothing here reaches a chain. */
async function signUp(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(`gd-${randomUUID().slice(0, 8)}@e2e.local`);
  await enterCode(page);
}
const stores = async (page: Page) => (await (await page.request.get("/api/v1/stores")).json()).data as { id: string; isSynthetic: boolean }[];
const fits = (page: Page) => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

test("setup guide: store, products, budget; leaving half-way comes back to the missing step", async ({ page }) => {
  await signUp(page);
  await page.getByLabel("Tên cửa hàng").fill("Thiết lập E2E (SYNTHETIC)");
  await page.getByRole("button", { name: "Tạo cửa hàng" }).click();
  await expect(page).toHaveURL(/\/app\/setup/);
  await expect(page.getByRole("heading", { name: "Cửa hàng bán những gì?" })).toBeVisible();
  await page.getByRole("button", { name: "Thêm sản phẩm" }).click();
  const form = page.getByRole("dialog", { name: "Thêm sản phẩm" });
  await form.getByLabel("Tên sản phẩm").fill("Trà thử (SYNTHETIC)");
  await form.getByLabel("Mã SKU").fill("GD-1");
  await form.getByLabel("Đơn vị bán").fill("chai");
  await form.getByRole("button", { name: "Thêm sản phẩm" }).click();
  await expect(form).toBeHidden();

  // leaves, and the overview points back to the step that is missing
  await page.goto("/app/dashboard");
  await expect(page.getByRole("region", { name: "Thiết lập cửa hàng" })).toContainText("Bạn dành bao nhiêu tiền để nhập hàng?");
  await page.getByRole("region", { name: "Thiết lập cửa hàng" }).getByRole("link").click();
  await expect(page.getByRole("heading", { name: "Bạn dành bao nhiêu tiền để nhập hàng?" })).toBeVisible();
  await page.getByRole("button", { name: "Cập nhật ngân sách" }).click();
  await page.locator("#budget-available").fill("5");
  await page.getByRole("dialog").getByRole("button", { name: "Lưu thay đổi" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.goto("/app/setup");
  await expect(page.getByRole("heading", { name: "Bạn có thể bắt đầu ngay" })).toBeVisible();
  await fits(page);
  await page.goto("/app/dashboard");
  await expect(page.getByRole("region", { name: "Thiết lập cửa hàng" })).toHaveCount(0);
});

test("sample store: from a suggestion to an approved order on one page, and the next step is always named", async ({ page }) => {
  await signUp(page);
  await page.getByRole("button", { name: "Mở cửa hàng mẫu" }).click();
  await expect(page).toHaveURL(/\/app\/dashboard/, { timeout: 45_000 });
  await expect(page.getByTestId("demo-guide")).toContainText("DEMO");
  await expect(page.getByText("không phải số liệu thật", { exact: false }).first()).toBeVisible();
  const [store] = await stores(page);
  expect(store!.isSynthetic).toBe(true);
  const invoice = await page.request.get(`/api/v1/stores/${store!.id}/demo-invoice`);
  expect([invoice.status(), invoice.headers()["content-type"]]).toEqual([200, "application/pdf"]);

  await expect(async () => {
    await page.goto("/app/forecast/recommendations");
    await expect(page.getByRole("link", { name: "Xem lại và đặt hàng" }).first()).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 45_000 });
  await fits(page);
  await page.getByRole("link", { name: "Xem lại và đặt hàng" }).first().click();
  // the reason, the quantity, the suppliers and the total are on one page
  const summary = page.getByRole("region", { name: "Tóm tắt đơn" });
  await expect(page.getByText(/Đề xuất nhập \d+/).first()).toBeVisible();
  await expect(page.getByRole("radio")).toHaveCount(2);
  const cheaper = await summary.getByTestId("goods-total").innerText();
  await page.getByRole("radio").nth(1).check();
  await expect(summary.getByTestId("goods-total")).not.toHaveText(cheaper);
  await page.getByRole("radio").first().check();
  await fits(page);
  // more than the budget: said before anything is created, and not approvable
  const qty = page.getByLabel(/^Số lượng /).first();
  const suggested = await qty.inputValue();
  await qty.fill("9000");
  await expect(summary).toContainText("Vượt ngân sách");
  await expect(summary.getByRole("button", { name: "Tạo và duyệt đơn" })).toBeDisabled();
  await qty.fill(suggested);
  await summary.getByRole("button", { name: "Tạo và duyệt đơn" }).click();
  await expect(page).toHaveURL(/\/app\/orders\/[0-9a-f-]{36}$/);

  const now = page.getByTestId("order-now");
  await expect(now).toContainText("Gửi đơn cho nhà cung cấp");
  await expect(page.getByText("Đã duyệt · chờ nhà cung cấp").first()).toBeVisible();
  await fits(page);
  await page.goto("/app/dashboard");
  await expect(page.getByTestId("next-actions")).toContainText("Gửi đơn cho nhà cung cấp");
  await page.getByTestId("next-actions").getByRole("link", { name: "Gửi nhà cung cấp" }).click();
  await expect(page).toHaveURL(/\/app\/orders\/[0-9a-f-]{36}$/);

  // a second press does not make a second sample store
  await page.goto("/onboarding");
  await page.getByRole("button", { name: "Mở cửa hàng mẫu" }).click();
  await expect(page).toHaveURL(/\/app\/dashboard/);
  expect(await stores(page)).toHaveLength(1);
});
