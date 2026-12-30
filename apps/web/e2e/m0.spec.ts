import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { enterCode } from "./sign-in";

/** Real sign-in with a code: the local dev page shows it because there is no email service. */
async function signIn(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await enterCode(page);
}

async function createStore(page: Page, name: string) {
  await expect(page).toHaveURL(/\/onboarding/);
  await page.getByLabel("Tên cửa hàng").fill(name);
  await page.getByLabel("Quốc gia").selectOption("VN");
  await page.getByRole("button", { name: "Tạo cửa hàng" }).click();
  await expect(page).toHaveURL(/\/app\/setup/);
  await page.goto("/app/dashboard"); // the setup guide opens first; the overview carries the store's name
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
}

test("anonymous users are sent to login", async ({ page }) => {
  await page.goto("/app/dashboard");
  await expect(page).toHaveURL(/\/login/);
  const api = await page.request.get("/api/v1/stores");
  expect(api.status()).toBe(401);
});

test("sign in → create store → add and edit a product", async ({ page }) => {
  const email = `owner-${randomUUID().slice(0, 8)}@e2e.local`;
  await signIn(page, email);
  await createStore(page, "Tạp hóa E2E");

  await page.getByRole("link", { name: "Kho hàng", exact: true }).first().click();
  await page.getByRole("link", { name: "Sản phẩm", exact: true }).first().click();
  await expect(page.getByText("Chưa có sản phẩm")).toBeVisible();
  await page.getByRole("button", { name: "Thêm sản phẩm" }).click();
  const dialog = page.getByRole("dialog", { name: "Thêm sản phẩm" });
  await dialog.getByLabel("Tên sản phẩm").fill("Coca-Cola lon 330ml");
  await dialog.getByLabel("Mã SKU").fill("COCA-330");
  await dialog.getByLabel("Đơn vị bán").fill("lon");
  await dialog.getByLabel("Số đơn vị mỗi thùng/lốc").fill("24");
  await dialog.getByLabel("Giá bán (USDC, không bắt buộc)").fill("0,45");
  await dialog.getByRole("button", { name: "Thêm sản phẩm" }).click();
  await expect(dialog).toBeHidden();
  const productLink = page.getByRole("link", { name: "Coca-Cola lon 330ml" });
  await expect(productLink).toBeVisible();

  // Duplicate SKU shows a clear Vietnamese error and creates nothing.
  await page.getByRole("button", { name: "Thêm sản phẩm" }).click();
  await dialog.getByLabel("Tên sản phẩm").fill("Bản trùng");
  await dialog.getByLabel("Mã SKU").fill("COCA-330");
  await dialog.getByLabel("Đơn vị bán").fill("lon");
  await dialog.getByRole("button", { name: "Thêm sản phẩm" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Mã SKU này đã được dùng");
  await dialog.getByRole("button", { name: "Đóng" }).click();

  await productLink.click();
  await page.getByLabel("Tồn kho an toàn").fill("20");
  await page.getByRole("button", { name: "Lưu thay đổi" }).click();
  await expect(page.getByText("Phiên bản 2")).toBeVisible();

  // Owner sees the audit trail for these actions.
  await page.goto("/app/audit");
  // desktop table and mobile list both exist in the DOM; check the one that is shown
  await expect(page.getByText("Sửa sản phẩm", { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(page.getByText("Thêm sản phẩm", { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(page.getByText("Tạo cửa hàng", { exact: true }).filter({ visible: true })).toBeVisible();
});

test("a button pressed before the page's script runs is not lost", async ({ page }) => {
  await signIn(page, `early-${randomUUID().slice(0, 8)}@e2e.local`);
  await createStore(page, "Tạp hóa bấm sớm");
  // a slow phone: the page is on the screen long before its script arrives
  await page.route("**/_next/static/**/*.js*", async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  await page.goto("/app/products", { waitUntil: "commit" });
  await page.getByRole("button", { name: "Thêm sản phẩm" }).first().click();
  expect(await page.evaluate(() => Boolean((window as { __early?: { press: unknown } }).__early?.press))).toBe(true);
  await expect(page.getByRole("dialog", { name: "Thêm sản phẩm" })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(1);
});

test("one tenant cannot reach another tenant's store", async ({ browser }) => {
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();

  await signIn(b, `b-${randomUUID().slice(0, 8)}@e2e.local`);
  await createStore(b, "Cửa hàng B");
  const storeB = (await (await b.request.get("/api/v1/stores")).json()).data[0].id as string;

  await signIn(a, `a-${randomUUID().slice(0, 8)}@e2e.local`);
  await createStore(a, "Cửa hàng A");

  expect((await a.request.get(`/api/v1/stores/${storeB}`)).status()).toBe(404);
  expect((await a.request.get(`/api/v1/stores/${storeB}/products`)).status()).toBe(404);
  const write = await a.request.post(`/api/v1/stores/${storeB}/products`, {
    headers: { "idempotency-key": randomUUID(), origin: "http://localhost:3100" },
    data: { sku: "X-1", name: "x", baseUnit: "cái" },
  });
  expect(write.status()).toBe(404);
  // Forcing the active-store cookie to B is refused, and the UI keeps showing A.
  const sw = await a.request.post("/app/switch", { form: { storeId: storeB }, headers: { origin: "http://localhost:3100" }, maxRedirects: 0 });
  expect(sw.status()).toBe(404);
  await a.goto("/app/dashboard");
  await expect(a.getByRole("heading", { level: 1, name: "Cửa hàng A" })).toBeVisible();

  await ctxA.close();
  await ctxB.close();
});
