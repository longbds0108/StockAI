import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

// AI_MODE=mock in playwright.config.ts: the paid model is never called here
test("the assistant asks for consent, answers with a page link, and changes nothing", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill(`ai-${randomUUID().slice(0, 8)}@e2e.local`);
  await page.getByRole("button", { name: "Gửi liên kết đăng nhập" }).click();
  await page.getByRole("link", { name: "Mở liên kết đăng nhập" }).click();
  await page.getByLabel("Tên cửa hàng").fill("Trợ lý E2E");
  await page.getByLabel("Quốc gia").selectOption("VN");
  await page.getByLabel("Tiền tệ của cửa hàng").selectOption("VND");
  await page.getByRole("button", { name: "Tạo cửa hàng" }).click();
  await page.waitForURL("**/app/**");

  await page.goto("/app/agent");
  await expect(page.getByText("một dịch vụ AI bên ngoài đặt tại Trung Quốc")).toBeVisible();
  await expect(page.getByLabel("Câu hỏi")).toHaveCount(0);
  await page.getByRole("button", { name: "Tôi đồng ý, bắt đầu" }).click();

  await expect(page.getByText("DEMO", { exact: true }).first()).toBeVisible();
  await page.getByLabel("Câu hỏi").fill("Hôm nay nên nhập gì?");
  await page.getByRole("button", { name: "Gửi" }).click();
  const log = page.getByRole("log");
  await expect(log.getByText("Đây là câu trả lời mẫu")).toBeVisible();
  await expect(log.getByText("AI giải thích, chưa thực hiện thao tác nào.")).toBeVisible();
  // no sideways scroll on a phone
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath("assistant.png"), fullPage: true });
  await log.getByRole("link", { name: "Đề xuất nhập" }).click();
  await expect(page).toHaveURL(/\/app\/forecast\/recommendations/);

  // consent is remembered in this browser; the chat is not kept
  await page.goto("/app/agent");
  await expect(page.getByLabel("Câu hỏi")).toBeVisible();
  await expect(page.getByText("Đây là câu trả lời mẫu")).toHaveCount(0);
});
