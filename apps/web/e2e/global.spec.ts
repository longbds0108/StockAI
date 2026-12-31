import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { COUNTRY_CODES } from "@stockai/shared";
import { enterCode } from "./sign-in";

/**
 * ADR-005 and ADR-008 end to end: a new store in Singapore, in English and USDC, buys from a supplier in Japan. A price in yen
 * is never taken over as USDC. All names and prices are SYNTHETIC.
 */
async function newStore(page: Page) {
  await page.goto("/login");
  await expect(page.getByRole("button", { name: "Send code" })).toBeVisible();
  await page.getByLabel("Email").fill(`gl-${randomUUID().slice(0, 8)}@e2e.local`);
  await enterCode(page);
  await page.getByLabel("Store name").fill("Global E2E");
  await expect(page.getByLabel("Time zone")).toHaveValue("Asia/Singapore"); // from the device
  await page.getByLabel("Country").selectOption("SG");
  await page.getByRole("button", { name: "Create a store" }).click();
  await expect(page).toHaveURL(/\/app\/setup/);
  return (await (await page.request.get("/api/v1/stores")).json()).data[0] as { id: string; currency: string; locale: string };
}

const VIETNAMESE = /[àáảãạăắằẳẵặâấầẩẫậđèẻẽẹêếềểễệìỉĩịòỏõọôốồổỗộơớờởỡợùủũụưứừửữựỳỷỹỵ]/i;
const KEY = /\b(common|orders|forecast|documents|inventory|settings|dashboard|sales|auth|nav|assistant|audit|treasury|transactions|onboarding|supplierLink|region|fx|import|finance|budget|chain|wallet|recovery|tx|escrow|swallet|order|bw|sw|se|sup|rs|dispute|error|qread|privacy|guide|todo|setup|vaultSetup|ready|report|buy|suggest|supplier|proposal|demo)\.[a-z][A-Za-z0-9]{3,}\b/;

test("a USDC store in English: product, foreign supplier, quote from a message, order, every page translated", async ({ page }) => {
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
  await page.getByText("More details (optional)").click();
  await page.getByLabel("Country").selectOption("JP");
  await page.getByLabel("Incoterm").selectOption("FOB");
  await page.getByRole("button", { name: "Add supplier" }).click();
  // a new supplier opens on their own page, where the prices go
  await expect(page.getByRole("heading", { name: "Osaka Tea (SYNTHETIC)" })).toBeVisible();

  // a purchase price and a quote read from the supplier's message: USDC only, and a price in yen is not taken over
  await page.getByLabel("Price of Green tea (SYNTHETIC)").fill("0.5");
  await page.getByRole("button", { name: "Save and use these prices" }).click();
  await expect(page.getByText("Confirmed", { exact: true }).first()).toBeVisible();
  await page.locator("summary", { hasText: "Current purchase prices" }).click();
  await expect(page.getByText(/0\.50 USDC \/ bottle/)).toBeVisible();
  await page.getByText("Enter new prices", { exact: true }).click();
  await page.getByText("Or fill in from a message, photo or PDF").click();
  await page.getByLabel("Paste the supplier's message").fill("Green tea (SYNTHETIC) ¥150");
  await page.getByRole("button", { name: "Read the message" }).click();
  await expect(page.getByText("The price is in another currency. Ask for a price in USDC.")).toBeVisible();
  await expect(page.getByLabel("Price of Green tea (SYNTHETIC)")).toHaveValue("");
  await page.getByLabel("Paste the supplier's message").fill("Green tea (SYNTHETIC) 0.45 USDC, minimum 4, delivery 3 days\nShipping fee 1.2 USDC");
  await page.getByRole("button", { name: "Read the message" }).click();
  await expect(page.getByLabel("Price of Green tea (SYNTHETIC)")).toHaveValue("0.45");
  await expect(page.getByLabel(/^Shipping fee/)).toHaveValue("1.2");
  await page.getByRole("button", { name: "Save and use these prices" }).click();
  await expect(page.getByText("Superseded", { exact: true }).first()).toBeVisible();

  await page.goto("/app/orders/new");
  await page.getByLabel("Quantity of Green tea (SYNTHETIC)").fill("4");
  await page.getByRole("button", { name: "Create draft order" }).click();
  await expect(page).toHaveURL(/\/app\/orders\/[0-9a-f-]{36}$/);
  const order = page.url();
  await expect(page.getByText("3.00 USDC", { exact: true }).first()).toBeVisible(); // 4 × 0.45 + 1.20

  // no page shows a message key or Vietnamese text
  const product = (await (await page.request.get(`/api/v1/stores/${store.id}/products`)).json()).data[0].id as string;
  const supplier = (await (await page.request.get(`/api/v1/stores/${store.id}/suppliers`)).json()).data[0].id as string;
  const pages = [`suppliers/${supplier}`, "dashboard", "setup", "setup?step=PRODUCTS", "setup?step=BUDGET", "setup?step=START", "orders/new", "inventory", `inventory/${product}`, "inventory/import", "products", `products/${product}`, "sales", "finance", "finance?tab=stock", "finance?tab=missing", "finance?tab=budget", "suppliers", "quotes", "orders", "incoming", "disputes", "documents", "forecast", "forecast/recommendations", "forecast/risk", `forecast/${product}`, "agent", "treasury", "transactions", "audit", "settings", "settings?tab=team", "settings?tab=security", "settings?tab=privacy"];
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
  await page.locator("#main").getByLabel("Language", { exact: true }).selectOption("vi");
  await expect(page.getByRole("heading", { level: 1, name: "Cài đặt" })).toBeVisible();
  // the store itself did not change
  expect((await (await page.request.get(`/api/v1/stores/${store.id}`)).json()).data).toMatchObject({ locale: "en-SG", currency: "USDC" });
  await page.locator("#main").getByLabel("Ngôn ngữ", { exact: true }).selectOption("en");
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();

  await page.getByLabel("Country").selectOption("US");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Changes saved")).toBeVisible();
  expect((await (await page.request.get(`/api/v1/stores/${store.id}`)).json()).data).toMatchObject({ country: "US", currency: "USDC", timezone: "America/New_York", unitSystem: "US", locale: "en-US" });
});

test("a language chosen before the page's scripts have arrived is not lost", async ({ page }) => {
  await newStore(page);
  let arrive = () => {};
  const scripts = new Promise<void>((done) => { arrive = done; });
  await page.route("**/_next/static/**/*.js*", async (route) => {
    await scripts;
    await route.continue();
  });
  // the page is there and can be used, nothing listens yet: a slow phone, or a busy computer
  await page.goto("/app/settings", { waitUntil: "commit" });
  await page.locator("#main").getByLabel("Language", { exact: true }).selectOption("vi");
  arrive();
  await expect(page.getByRole("heading", { level: 1, name: "Cài đặt" })).toBeVisible();
  await expect(page.locator("#main").getByLabel("Ngôn ngữ", { exact: true })).toHaveValue("vi");
});
