import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { shownCode } from "./sign-in";

/** The page that takes the code: what it shows must follow the server's real answer. */
async function open(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(`otp-${randomUUID().slice(0, 8)}@e2e.local`);
  await page.getByRole("button", { name: "Gửi mã đăng nhập" }).click();
  await expect(page).toHaveURL(/\/login\/verify/);
  await expect(page.locator("#code")).toBeFocused();
  return shownCode(page);
}
const card = (page: Page) => page.locator("[data-phase]");
const cells = (page: Page) => page.locator('[class*="cell"]');
const digits = async (page: Page) => (await cells(page).allInnerTexts()).map((x) => x.trim());
const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, "0");
/** Counts the requests of the page and holds them until they are released; later ones pass at once. */
async function hold(page: Page) {
  const waiting: (() => void)[] = [];
  let sent = 0;
  let open = false;
  await page.route("**/login/verify", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    sent++;
    if (!open) await new Promise<void>((r) => waiting.push(r));
    return route.continue();
  });
  return { sent: () => sent, release: () => { open = true; waiting.splice(0).forEach((r) => r()); } };
}

test("the boxes turn while the answer is awaited, merge only on a yes, and nothing on the page moves", async ({ page }) => {
  const code = await open(page);
  const answer = await hold(page);
  const place = await card(page).boundingBox();
  await page.keyboard.type(code);
  await expect(card(page)).toHaveAttribute("data-phase", "verifying");
  await expect(page.getByRole("button", { name: "Đang kiểm tra mã…" })).toBeVisible();
  // no answer, no success, however long it takes; and pressing on sends nothing more
  await page.waitForTimeout(2_500);
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Đang kiểm tra mã…" }).click();
  await expect(card(page)).toHaveAttribute("data-phase", "verifying");
  expect(answer.sent()).toBe(1);
  expect(await card(page).boundingBox()).toEqual(place);

  // six equal distances from one centre, and from box to box: a regular hexagon
  const at = (await cells(page).evaluateAll((all) => all.map((e) => e.getBoundingClientRect()).map((r) => [r.x + r.width / 2, r.y + r.height / 2]))) as [number, number][];
  const [cx, cy] = [0, 1].map((k) => at.reduce((s, p) => s + p[k as 0 | 1], 0) / 6) as [number, number];
  const radii = at.map(([x, y]) => Math.hypot(x - cx, y - cy));
  for (const r of radii) expect(Math.abs(r - radii[0]!)).toBeLessThan(2);
  for (const p of at) expect(Math.abs(Math.min(...at.filter((q) => q !== p).map((q) => Math.hypot(p[0] - q[0], p[1] - q[1]))) - radii[0]!)).toBeLessThan(2);

  const seen = card(page).evaluate((e) => new Promise<string[]>((done) => {
    const phases: string[] = [];
    new MutationObserver(() => { phases.push((e as HTMLElement).dataset.phase!); if (phases.at(-1) === "done") done(phases); }).observe(e, { attributeFilter: ["data-phase"] });
  }));
  answer.release();
  expect(await seen).toEqual(["merging", "done"]);
  await expect(page.getByText("Xác minh thành công").first()).toBeVisible();
  expect(await card(page).boundingBox()).toEqual(place);
  await expect(page).toHaveURL(/\/onboarding/);
});

test("after a full load of the page the code can be typed at once, without a press on the box first", async ({ page }) => {
  const code = await open(page);
  await page.reload();
  await expect(page.locator("#code")).toBeFocused();
  await page.keyboard.type(code);
  await expect(page).toHaveURL(/\/onboarding/);
});

test("a refusal and a lost connection each say what happened, and the page takes digits again", async ({ page }) => {
  const code = await open(page);
  const place = await card(page).boundingBox();
  await page.keyboard.type(wrong(code));
  await expect(page.locator("main").getByRole("alert")).toHaveText(/^Mã không đúng/);
  await expect(page.locator("#code")).toBeFocused();
  await expect(page.locator("#code")).toHaveAttribute("aria-invalid", "true");
  expect(await digits(page)).toEqual(["", "", "", "", "", ""]);
  expect(await card(page).boundingBox()).toEqual(place);

  // without a connection the code was never looked at: it stays, and the button sends it again
  await page.route("**/login/verify", (r) => (r.request().method() === "POST" ? r.abort() : r.continue()));
  await page.keyboard.type(code);
  await expect(page.locator("main").getByRole("alert")).toHaveText(/^Không kết nối được/);
  expect(await digits(page)).toEqual([...code]);
  await page.unroute("**/login/verify");
  await page.getByRole("button", { name: "Xác nhận và tiếp tục" }).click();
  await expect(page).toHaveURL(/\/onboarding/);
});

test("a code whose time is over is called expired", async ({ page, context }) => {
  const code = await open(page);
  await context.clearCookies({ name: "stockai_login_email" }); // the cookie ends together with the code
  await page.keyboard.type(code);
  await expect(page.locator("main").getByRole("alert")).toHaveText(/^Mã đã hết hạn/);
});

test("keyboard and paste: digits only, arrows and Backspace, a whole code with spaces", async ({ page, context }) => {
  const code = await open(page);
  const input = page.locator("#code");
  await page.keyboard.type("1a2-3");
  expect(await digits(page)).toEqual(["1", "2", "3", "", "", ""]);
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.type("9"); // replaces the second digit
  await expect(input).toHaveValue("193");
  await page.keyboard.press("End");
  await page.keyboard.press("Backspace");
  await expect(input).toHaveValue("19");
  const first = (await cells(page).first().boundingBox())!;
  await page.mouse.click(first.x + 5, first.y + 5);
  await page.keyboard.press("Backspace");
  await expect(input).toHaveValue("9");
  await page.getByRole("link", { name: "Đổi email" }).focus();
  await input.focus();

  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate((text) => navigator.clipboard.writeText(text), `StockAI: ${code.slice(0, 3)} ${code.slice(3)}`);
  await page.keyboard.press("ControlOrMeta+V");
  await expect(page).toHaveURL(/\/onboarding/);
});

test("six boxes stay on one row on the smallest phone, and without motion nothing turns", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const code = await open(page);
  const answer = await hold(page);
  const row = async () => (await cells(page).evaluateAll((all) => all.map((e) => e.getBoundingClientRect()).map((r) => ({ x: r.x, right: r.right, y: Math.round(r.y) })))) as { x: number; right: number; y: number }[];
  const before = await row();
  expect(new Set(before.map((b) => b.y)).size).toBe(1);
  for (const [i, b] of before.slice(1).entries()) expect(b.x).toBeGreaterThan(before[i]!.right);
  expect(before[0]!.x).toBeGreaterThan(0);
  expect(before[5]!.right).toBeLessThan(320);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.keyboard.type(code);
  await expect(card(page)).toHaveAttribute("data-phase", "verifying");
  await page.waitForTimeout(400);
  expect(await row()).toEqual(before);
  answer.release();
  await expect(page).toHaveURL(/\/onboarding/);
});
