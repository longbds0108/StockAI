import { randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { enterCode } from "./sign-in";

// AI_MODE=mock in playwright.config.ts: the paid model is never called here
async function signedIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(`bot-${randomUUID().slice(0, 8)}@e2e.local`);
  await enterCode(page);
  await page.getByLabel("Tên cửa hàng").fill("Bạn đồng hành");
  await page.getByLabel("Quốc gia").selectOption("VN");
  await page.getByRole("button", { name: "Tạo cửa hàng" }).click();
  await expect(page).toHaveURL(/\/app\/setup/);
  const bot = page.getByTestId("companion");
  await expect(bot).toHaveAttribute("data-spot", /corner|aside/);
  return { bot, ball: bot.getByRole("button"), panel: page.getByRole("dialog", { name: "Trợ lý AI" }) };
}
const noSidewaysScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

test("greets once in a session on the overview, then keeps its place from page to page", async ({ page }) => {
  const { bot } = await signedIn(page);
  await page.goto("/app/dashboard");
  await expect(bot).toHaveAttribute("data-spot", "centre");
  await expect(bot.getByText(/^Chào buổi .*Bạn đồng hành/)).toBeVisible();
  // the words stand right above the ball
  const middle = async (l: Locator) => l.boundingBox().then((b) => b!.x + b!.width / 2);
  await expect.poll(async () => Math.abs((await middle(bot.getByText(/^Chào buổi/))) - (await middle(bot.getByRole("button")))), { intervals: [100] }).toBeLessThan(6);
  await expect(bot).toHaveAttribute("data-spot", /corner|aside/);
  await expect(page.getByRole("dialog")).toHaveCount(0); // never opens by itself
  await noSidewaysScroll(page);

  // the same element goes along to another page
  await bot.evaluate((el) => ((el as HTMLElement & { mark?: boolean }).mark = true));
  await page.getByRole("link", { name: /^(Kho hàng)$/ }).filter({ visible: true }).first().click();
  await expect(page).toHaveURL(/\/app\/inventory/);
  expect(await bot.evaluate((el) => (el as HTMLElement & { mark?: boolean }).mark)).toBe(true);

  await page.goto("/app/dashboard");
  await expect(bot).toHaveAttribute("data-spot", /corner|aside/);
  await expect(bot.getByText(/^Chào buổi/)).toHaveCount(0);
});

test("the welcome ends as soon as somebody starts to work", async ({ page }) => {
  const { bot } = await signedIn(page);
  await page.goto("/app/dashboard");
  await expect(bot).toHaveAttribute("data-spot", "centre");
  await page.keyboard.press("Tab");
  await expect(bot).toHaveAttribute("data-spot", /corner|aside/, { timeout: 700 });

  // the same when the window changes its size, and it ends up inside the new window
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await expect(bot).toHaveAttribute("data-spot", "centre");
  await page.setViewportSize({ width: 700, height: 600 });
  await expect(bot).toHaveAttribute("data-spot", /corner|aside/, { timeout: 700 });
  await expect.poll(async () => (await bot.getByRole("button").boundingBox())!.x, { timeout: 5000 }).toBeGreaterThan(600);
  await expect(bot.getByRole("button")).toBeInViewport();
  expect(errors).toEqual([]);
});

test("answers in the panel with the existing assistant, keeps the talk between pages, closes with Escape", async ({ page, isMobile }) => {
  const { bot, ball, panel } = await signedIn(page);
  await page.goto("/app/orders");
  await ball.click();
  await expect(panel).toBeVisible();
  // consent comes first here as well
  await expect(panel.getByLabel("Câu hỏi")).toHaveCount(0);
  await panel.getByRole("button", { name: "Tôi đồng ý, bắt đầu" }).click();
  await expect(panel.getByText("DEMO", { exact: true })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Các đơn đang mở khi nào giao tới?" })).toBeVisible();
  await panel.getByRole("button", { name: "Có đơn nhập nào đang chờ không?" }).click();
  await expect(panel.getByRole("log").getByText("Đây là câu trả lời mẫu")).toBeVisible();
  await noSidewaysScroll(page);

  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(ball).toBeFocused();
  await expect(bot).toHaveAttribute("data-spot", /corner|aside/);
  await ball.press("Enter");
  await expect(panel.getByText("Đây là câu trả lời mẫu")).toBeVisible();
  // a link in an answer: the panel stays beside the page, on a phone it makes room
  await panel.getByRole("log").getByRole("link", { name: "Đề xuất nhập" }).click();
  await expect(page).toHaveURL(/\/app\/forecast\/recommendations/);
  if (isMobile) await expect(panel).toBeHidden();
  else await expect(panel.getByText("Đây là câu trả lời mẫu")).toBeVisible();
});

test("a failed answer is said plainly; an answer that comes after closing is announced", async ({ page }) => {
  const { bot, ball, panel } = await signedIn(page);
  await ball.click();
  await panel.getByRole("button", { name: "Tôi đồng ý, bắt đầu" }).click();
  await page.route("**/assistant", (r) => r.fulfill({ status: 503, json: { error: { code: "ASSISTANT_UNAVAILABLE", message: "x" } } }), { times: 1 });
  await panel.getByLabel("Câu hỏi").fill("Mặt hàng nào sắp hết?");
  await panel.getByRole("button", { name: "Gửi" }).click();
  await expect(panel.getByRole("alert")).toContainText("Trợ lý AI chưa trả lời được");
  await expect(bot.locator("[data-mood]")).toHaveAttribute("data-mood", "error");

  let go = () => {};
  const held = new Promise<void>((resolve) => (go = resolve));
  await page.route("**/assistant", async (r) => (await held, r.continue()), { times: 1 });
  await panel.getByRole("button", { name: "Gửi" }).click();
  await expect(bot.locator("[data-mood]")).toHaveAttribute("data-mood", "thinking");
  await panel.getByRole("button", { name: "Đóng", exact: true }).click();
  go();
  await expect(bot.getByText("Đã có câu trả lời. Bấm để xem.")).toBeVisible();
});

test("can be folded away, hidden, and brought back", async ({ page }) => {
  const { bot, ball, panel } = await signedIn(page);
  await ball.click();
  await panel.getByRole("button", { name: "Thu gọn vào cạnh màn hình" }).click();
  await page.reload();
  await expect(bot).toHaveAttribute("data-spot", "aside");
  // at the edge both eyes stay in sight
  await page.mouse.move(100, 200);
  await expect(async () => {
    const width = await page.evaluate(() => window.innerWidth);
    for (const eye of await bot.locator("path").all()) {
      const b = (await eye.boundingBox())!;
      expect(b.x + b.width).toBeLessThan(width);
    }
  }).toPass({ timeout: 5000 });
  await ball.click();
  await panel.getByRole("button", { name: "Ẩn trên mọi trang" }).click();
  await expect(bot).toHaveCount(0);
  await page.goto("/app/agent");
  await expect(page.getByText("Trợ lý đang ẩn ở các trang khác.")).toBeVisible();
  await page.getByRole("button", { name: "Hiện lại" }).click();
  await expect(bot).toHaveCount(1);
});

test("reduced motion: no arrival, no floating, everything still works", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { bot, ball, panel } = await signedIn(page);
  await page.goto("/app/dashboard");
  await expect(bot).toHaveAttribute("data-spot", /corner|aside/);
  expect(await bot.evaluate((el) => el.getAnimations({ subtree: true }).filter((a) => a.playState === "running").length)).toBeLessThanOrEqual(1);
  await ball.click();
  await expect(panel).toBeVisible();
});
