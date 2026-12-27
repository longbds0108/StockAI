import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import en from "../lib/i18n/messages/en.json";
import vi from "../lib/i18n/messages/vi.json";
import { enterCode } from "./sign-in";

/** One language from the landing page to the dashboard: the last one the person chose, else the saved one, else English. */
type Language = "en" | "vi";
const CATALOG: Record<Language, Record<string, string>> = { en, vi };
const APP_PAGES = ["/app/dashboard", "/app/setup", "/app/products", "/app/inventory", "/app/sales", "/app/documents", "/app/forecast", "/app/forecast/recommendations", "/app/orders", "/app/suppliers", "/app/quotes", "/app/finance", "/app/agent", "/app/settings"];

/** Texts that exist in the other language only: one of them on its own line means that two languages are mixed. */
const only = (language: Language) => {
  const mine = new Set(Object.values(CATALOG[language]));
  return new Set(Object.values(CATALOG[language === "en" ? "vi" : "en"]).filter((x) => !mine.has(x) && !x.includes("{")));
};
const FOREIGN = { en: only("en"), vi: only("vi") };
const VIETNAMESE = /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i;

async function expectOneLanguage(page: Page, language: Language) {
  await expect(page.locator("html")).toHaveAttribute("lang", language);
  // the pickers name each language in its own words; Côte d’Ivoire is spelled so in English too
  const lines = (await page.locator("body").innerText()).split("\n").map((x) => x.trim()).filter((x) => x && x !== "Tiếng Việt" && x !== "English" && x !== "Côte d’Ivoire");
  expect(lines.filter((x) => FOREIGN[language].has(x) || (language === "en" && VIETNAMESE.test(x))), page.url()).toEqual([]);
}
const newEmail = () => `lang-${randomUUID().slice(0, 8)}@e2e.local`;
async function signIn(page: Page, email: string) {
  await page.locator("input[type=email]").fill(email);
  await enterCode(page);
}
/** Every language can be created from a page shown in either language. */
async function createStore(page: Page, language: Language) {
  await expect(page).toHaveURL(/\/onboarding/);
  await page.locator("#name").fill("Corner shop");
  await page.locator("#storeLanguage").selectOption(language);
  await page.locator("form button[type=submit]").first().click();
  await expect(page).toHaveURL(/\/app\/setup/);
}
const setLanguage = (page: Page, language: Language) => page.context().addCookies([{ name: "stockai_lang", value: language, url: "http://localhost:3100" }]);

for (const [before, chosen] of [["vi", "en"], ["en", "vi"]] as const) {
  test(`a new store in ${chosen} opens in ${chosen} on a device that used ${before}, and stays so`, async ({ page }) => {
    test.setTimeout(240_000); // 14 pages, each compiled on its first visit
    const email = newEmail();
    await setLanguage(page, before);
    await page.goto("/login");
    await expectOneLanguage(page, before);
    await signIn(page, email);
    await createStore(page, chosen);
    await expectOneLanguage(page, chosen);
    for (const path of APP_PAGES) {
      await page.goto(path);
      await expect(page.locator("main h1").first()).toBeVisible();
      await expectOneLanguage(page, chosen);
      // a new store counts in USDC everywhere (ADR-008)
      expect(await page.locator("body").innerText(), path).not.toMatch(/₫|\bVND\b|\d\s?đ\b/);
    }

    await page.goto("/app/dashboard");
    await page.reload();
    await expectOneLanguage(page, chosen);
    await page.getByRole("button", { name: CATALOG[chosen]["common.account"], exact: true }).click();
    await page.getByRole("button", { name: CATALOG[chosen]["common.signOut"], exact: true }).click();
    await expect(page).toHaveURL(/\/login|\/$/);
    await expectOneLanguage(page, chosen);

    // another device: nothing chosen there yet, so the language saved with the store counts
    await page.context().clearCookies();
    await page.goto("/login");
    await expectOneLanguage(page, "en");
    await signIn(page, email);
    await expect(page).toHaveURL(/\/app\//);
    await page.goto("/app/dashboard");
    await expectOneLanguage(page, chosen);
  });
}

for (const language of ["en", "vi"] as const) {
  test(`landing page to dashboard in ${language}`, async ({ page }) => {
    const text = CATALOG[language];
    await page.goto("/");
    await expectOneLanguage(page, "en");
    if (language === "vi") await page.getByRole("button", { name: "Tiếng Việt" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(text["landing.heroTitle"]!);
    await expectOneLanguage(page, language);

    await page.locator("#top").getByRole("link", { name: text["landing.getStarted"], exact: true }).first().click();
    await expect(page).toHaveURL(/\/login/);
    await expectOneLanguage(page, language);
    await signIn(page, newEmail());
    await expect(page).toHaveURL(/\/onboarding/);
    await expectOneLanguage(page, language);
    // the form proposes the language in use
    await expect(page.locator("#storeLanguage")).toHaveValue(language);
    await createStore(page, language);
    await page.goto("/app/dashboard");
    await expectOneLanguage(page, language);
    // the guide is in the menu, and opens beside the work
    const guide = page.getByRole("link", { name: text["docs.title"], exact: true });
    await expect(guide).toBeVisible();
    await expect(guide).toHaveAttribute("href", "/docs");
    await expect(guide).toHaveAttribute("target", "_blank");
    // the button also fits next to the store's name on a phone
    await page.setViewportSize({ width: 375, height: 812 });
    await page.reload();
    await expect(page.getByRole("button", { name: text["common.account"], exact: true })).toBeInViewport({ ratio: 1 });
    // the sidebar's room closes in 200 ms
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), { timeout: 5_000 }).toBe(375);

    await page.getByRole("banner").getByRole("button", { name: text["common.openMenu"], exact: true }).click();
    await expect(guide).toBeVisible();
    await page.keyboard.press("Escape");

    // the same button in the dashboard, and back on the landing page
    const other = language === "en" ? "vi" : "en";
    await page.getByRole("button", { name: other === "en" ? "English" : "Tiếng Việt" }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", other);
    await expectOneLanguage(page, other);
    await page.goto("/");
    await expectOneLanguage(page, other);
    await page.goto("/no-such-page");
    await expectOneLanguage(page, other);
  });
}

for (const [first, second] of [["en", "vi"], ["vi", "en"]] as const) {
  test(`the companion speaks ${first}, and ${second} as soon as that is chosen`, async ({ page }) => {
    const [a, b] = [CATALOG[first], CATALOG[second]];
    const bot = page.getByTestId("companion");
    const greeting = (language: Language) => bot.getByText(language === "en" ? /^Good (morning|afternoon|evening), Corner shop!/ : /^Chào buổi (sáng|chiều|tối), Corner shop!/);
    const choose = (language: Language) => page.getByRole("button", { name: language === "en" ? "English" : "Tiếng Việt" }).click();
    await setLanguage(page, first);
    await page.goto("/login");
    await signIn(page, newEmail());
    await createStore(page, first);

    await page.goto("/app/dashboard");
    await expect(greeting(first)).toBeVisible();
    await expect(greeting(second)).toHaveCount(0);
    await expect(bot).toHaveAttribute("data-spot", /corner|aside/);
    await expect(bot.getByRole("button")).toHaveAccessibleName(a["companion.ask"]!);

    // the panel: consent, suggestions, answer
    await bot.getByRole("button").click();
    const panel = page.locator("#companion-panel");
    await panel.getByRole("button", { name: a["assistant.iAgreeStart"] }).click();
    await expectOneLanguage(page, first);
    await panel.getByRole("button", { name: a["assistant.whichItemsAreRunningOut"] }).click();
    await expect(panel.getByRole("log").getByText(a["assistant.mockAnswer"]!)).toBeVisible();
    await expectOneLanguage(page, first);
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();

    // the other language, without loading the page again
    await choose(second);
    await expect(bot.getByRole("button")).toHaveAccessibleName(b["companion.ask"]!);
    await bot.getByRole("button").click();
    await expect(panel).toHaveAccessibleName(b["common.aiAssistant"]!);
    await expectOneLanguage(page, second);
    await panel.getByRole("button", { name: b["assistant.whichItemsAreRunningOut"] }).click();
    await expect(panel.getByRole("log").getByText(b["assistant.mockAnswer"]!)).toBeVisible();
    await expectOneLanguage(page, second);

    // the welcome of the next session
    await page.keyboard.press("Escape");
    await page.evaluate(() => sessionStorage.clear());
    await page.reload();
    await expect(greeting(second)).toBeVisible();
    await page.context().addCookies([{ name: "stockai_lang", value: first, url: "http://localhost:3100" }]);
    await page.evaluate(() => sessionStorage.clear());
    await page.reload();
    await expect(greeting(first)).toBeVisible();
  });
}

test("the landing page keeps to the product: no links to nowhere, no words about payments under the hood", async ({ page }) => {
  for (const language of ["en", "vi"] as const) {
    await setLanguage(page, language);
    await page.goto("/");
    const html = await page.content();
    const links = await page.locator("a").evaluateAll((all) => all.map((a) => a.getAttribute("href")));
    expect([...new Set(links)].sort()).toEqual(["/#how-it-works", "/#product", "/#top", "/docs", "/login"]);
    for (const id of ["how-it-works", "product", "top"]) await expect(page.locator(`#${id}`)).toHaveCount(1);
    const visible = (await page.locator("body").innerText()) + (await page.title());
    expect(visible).not.toMatch(/github|\bdemo\b|testnet|₫|\bVND\b|\bwallet\b|\bví\b|escrow|ký quỹ|on-chain|blockchain|\barc\b|circle/i);
    const today = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", day: "numeric", month: "numeric" }).formatToParts();
    const part = (type: string) => today.find((p) => p.type === type)!.value;
    if (language === "vi") await expect(page.locator("#product")).toContainText(`, ${Number(part("day"))} thg ${Number(part("month"))}`);
    expect(visible).not.toMatch(/zalo/i); // hardly known outside Vietnam
    expect(html).not.toMatch(/href="[^"]*(github|circle\.com|arc\.network|arcscan)/i);
  }
});

test("the user guide is one press away, in both languages, and names the buttons as the app does", async ({ page }) => {
  for (const language of ["en", "vi"] as const) {
    const text = CATALOG[language];
    await setLanguage(page, language);
    await page.goto("/");
    await page.getByRole("navigation", { name: text["landing.nav"] }).getByRole("link", { name: text["docs.nav"], exact: true }).click();
    await expect(page).toHaveURL(/\/docs$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(text["docs.title"]!);
    await expectOneLanguage(page, language);
    // every entry of the contents leads to a section, and no name was left unfilled
    const contents = page.getByRole("navigation", { name: text["docs.contents"] }).getByRole("link");
    const targets = await contents.evaluateAll((all) => all.map((a) => a.getAttribute("href")!));
    expect(targets).toHaveLength(7);
    for (const id of targets) await expect(page.locator(`section${id}`)).toHaveCount(1);
    expect(await page.locator("main").innerText()).not.toMatch(/[{}]|docs\./);
    await expect(page.locator("#orders strong").first()).toHaveText(text["buy.approve"]!);
    await page.getByText(text["docs.help.code"]!).click();
    await expect(page.getByText(text["docs.help.codeAnswer"]!)).toBeVisible();
    // and back to a part of the landing page
    await page.getByRole("navigation", { name: text["landing.nav"] }).getByRole("link", { name: text["landing.how"], exact: true }).click();
    await expect(page).toHaveURL(/\/#how-it-works$/);
  }
});
