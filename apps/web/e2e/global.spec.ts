import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { COUNTRY_CODES } from "@stockai/shared";

/**
 * ADR-005 end to end: a new store in Singapore, in English and USDC, buys from a supplier in Japan who quotes in yen.
 * All names, prices and exchange rates are SYNTHETIC (FX_PROVIDER=mock, labelled DEMO on screen).
 */
async function newStore(page: Page) {
  await page.goto("/login");
  await expect(page.getByRole("button", { name: "Send sign-in link" })).toBeVisible();
  await page.getByLabel("Email").fill(`gl-${randomUUID().slice(0, 8)}@e2e.local`);
  await page.getByRole("button", { name: "Send sign-in link" }).click();
  await page.getByRole("link", { name: "Open the sign-in link" }).click();
  await page.getByLabel("Store name").fill("Global E2E");
  await expect(page.getByLabel("Store currency")).toHaveValue("USDC");
  await expect(page.getByLabel("Time zone")).toHaveValue("Asia/Singapore"); // from the device
  await page.getByLabel("Country").selectOption("SG");
  await page.getByRole("button", { name: "Create a store" }).click();
  await expect(page).toHaveURL(/\/app\/dashboard/);
  return (await (await page.request.get("/api/v1/stores")).json()).data[0] as { id: string; currency: string; locale: string };
}

const VIETNAMESE = /[àáảãạăắằẳẵặâấầẩẫậđèẻẽẹêếềểễệìỉĩịòỏõọôốồổỗộơớờởỡợùủũụưứừửữựỳỷỹỵ]/i;
const KEY = /\b(common|orders|forecast|documents|inventory|settings|dashboard|sales|auth|nav|assistant|audit|treasury|transactions|onboarding|supplierLink|region|fx|import|finance)\.[a-z][A-Za-z0-9]{3,}\b/;

test("a USDC store in English: product, foreign supplier, yen quote, order, every page translated", async ({ page }) => {
  test.setTimeout(240_000);
  const store = await newStore(page);
  expect(store).toMatchObject({ currency: "USDC", locale: "en-SG" });

  // a price in the store's own currency
  await page.goto("/app/products?new=1");
  const dialog = page.getByRole("dialog", { name: "Add product" });
  await dialog.getByLabel("Product name").fill("Green tea (SYNTHETIC)");
  await dialog.getByLabel("SKU").fill("TEA-1");
  await dialog.getByLabel("Selling unit").fill("bottle");
  await dialog.getByLabel("Selling price (USDC, optional)").fill("1.25");
  await dialog.getByRole("button", { name: "Add product" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("1.25 USDC").filter({ visible: true }).first()).toBeVisible();

  // a supplier in another country
  await page.goto("/app/suppliers");
  await page.getByLabel("Supplier name").fill("Osaka Tea (SYNTHETIC)");
  await page.getByText("Supplier in another country (optional)").click();
  await page.getByLabel("Country").selectOption("JP");
  await page.getByLabel("Usual quote currency").selectOption("JPY");
  await page.getByLabel("Incoterm").selectOption("FOB");
  await page.getByRole("button", { name: "Add supplier" }).click();
  await page.getByRole("link", { name: "Osaka Tea (SYNTHETIC)" }).first().click();

  // purchase price and quote in yen; nothing is converted
  await page.getByLabel("Purchase price (¥ per unit)").fill("150");
  await page.getByRole("button", { name: "Save price" }).click();
  await expect(page.getByText(/¥150 \/ bottle/)).toBeVisible();
  await expect(page.getByLabel("Quote currency", { exact: true })).toHaveValue("JPY");
  await page.getByRole("button", { name: "Create draft quote" }).click();
  await page.getByRole("button", { name: "Confirm quote" }).click();
  await expect(page.getByText("Confirmed", { exact: true }).first()).toBeVisible();

  await page.goto("/app/orders/new");
  await page.getByLabel("Quantity of Green tea (SYNTHETIC)").fill("4");
  await page.getByRole("button", { name: "Create draft order" }).click();
  await expect(page).toHaveURL(/\/app\/orders\/[0-9a-f-]{36}$/);
  const order = page.url();
  // the original amount stays the amount; the estimate names its rate, its assumption and that it is a demo rate
  await expect(page.getByText("JP¥600", { exact: true }).first()).toBeVisible(); // how English in Singapore writes yen
  await expect(async () => {
    await page.reload();
    await expect(page.getByText(/≈ 3\.75 USDC at the rate of .*Assumes 1 USDC = 1 USD\. DEMO\./)).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });

  // no page shows a message key or Vietnamese text
  const product = (await (await page.request.get(`/api/v1/stores/${store.id}/products`)).json()).data[0].id as string;
  const supplier = (await (await page.request.get(`/api/v1/stores/${store.id}/suppliers`)).json()).data[0].id as string;
  const pages = [`suppliers/${supplier}`, "dashboard", "inventory", `inventory/${product}`, "inventory/import", "products", `products/${product}`, "sales", "finance", "finance?tab=stock", "finance?tab=missing", "suppliers", "quotes", "orders", "incoming", "disputes", "documents", "forecast", "forecast/recommendations", "forecast/risk", `forecast/${product}`, "agent", "treasury", "transactions", "audit", "settings", "settings?tab=team", "settings?tab=security", "settings?tab=ai"];
  // English country names with accents (São Tomé, Côte d’Ivoire) come from the browser and are correct
  const countries = await page.evaluate((codes) => codes.map((c) => new Intl.DisplayNames("en-SG", { type: "region" }).of(c) ?? c), [...COUNTRY_CODES]);
  for (const url of [order, ...pages.map((p) => `/app/${p}`)]) {
    await page.goto(url);
    await expect(page.locator("main h1").first()).toBeVisible();
    const text = countries.reduce((s, name) => s.replaceAll(name, ""), await page.locator("body").innerText()).replace(/Tiếng Việt|“Tên sản phẩm”|“Tồn đầu”|Café/g, "");
    expect(text.match(KEY)?.[0], url).toBeUndefined();
    expect(text.match(new RegExp(`.{0,30}${VIETNAMESE.source}.{0,30}`, "i"))?.[0], url).toBeUndefined();
    expect(await page.title(), url).not.toMatch(KEY);
    // longer English words must not push a phone screen sideways
    await page.setViewportSize({ width: 390, height: 844 });
    const width = () => page.evaluate(() => document.documentElement.scrollWidth);
    await page.waitForFunction(() => document.documentElement.scrollWidth <= 390, null, { timeout: 4_000 }).catch(() => undefined);
    expect.soft(await width(), `${url} on a phone`).toBeLessThanOrEqual(390);
    await page.setViewportSize({ width: 1280, height: 720 });
  }
});

test("language is the reader's choice; region settings belong to the store", async ({ page }) => {
  const store = await newStore(page);
  await page.goto("/app/settings");
  await page.getByLabel("Language", { exact: true }).selectOption("vi");
  await expect(page.getByRole("heading", { level: 1, name: "Cài đặt" })).toBeVisible();
  // the store itself did not change
  expect((await (await page.request.get(`/api/v1/stores/${store.id}`)).json()).data).toMatchObject({ locale: "en-SG", currency: "USDC" });
  await page.getByLabel("Ngôn ngữ", { exact: true }).selectOption("en");
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();

  await page.getByLabel("Country").selectOption("US");
  await page.getByLabel("Store currency").selectOption("USD");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Changes saved")).toBeVisible();
  expect((await (await page.request.get(`/api/v1/stores/${store.id}`)).json()).data).toMatchObject({ country: "US", currency: "USD", timezone: "America/New_York", unitSystem: "US", locale: "en-US" });
});
