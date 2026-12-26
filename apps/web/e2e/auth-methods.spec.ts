import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { enterCode, shownCode } from "./sign-in";

const newEmail = () => `code-${randomUUID().slice(0, 8)}@e2e.local`;
async function askForCode(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Gửi mã đăng nhập" }).click();
  await expect(page).toHaveURL(/\/login\/verify/);
  return shownCode(page);
}
/** Types a code; the sixth digit sends it. Ends when the page takes digits again, or has moved on. */
async function tryCode(page: Page, code: string) {
  const card = page.locator("[data-phase]");
  await expect(card).toHaveAttribute("data-phase", "typing");
  await Promise.all([page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/login/verify")), page.locator("#code").fill(code)]);
  await expect.poll(async () => !page.url().includes("/login") || (await page.locator('[data-phase="typing"]').count()) === 1).toBe(true);
}
const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, "0");

test("there are two ways to sign in: a code by email, and Google", async ({ page, request }) => {
  await page.goto("/login");
  await expect(page.getByLabel("Email")).toBeVisible();
  await expect(page.getByRole("button", { name: "Tiếp tục với Google" })).toBeVisible();
  await expect(page.locator(".app-card").getByRole("button")).toHaveCount(2);
  await expect(page.getByText(/passkey/i)).toHaveCount(0);
  expect(Object.keys(await (await request.get("/api/auth/providers")).json()).filter((p) => p !== "google")).toEqual(["email"]);
});

test("the code signs in, once, and the same email comes back to the same account", async ({ page, browser }) => {
  const email = newEmail();
  const code = await askForCode(page, email);
  expect(code).toMatch(/^\d{6}$/);
  await tryCode(page, wrong(code));
  await expect(page.getByRole("alert").filter({ hasText: "Mã không đúng" })).toBeVisible();
  await tryCode(page, code);
  await expect(page).toHaveURL(/\/onboarding/);
  await page.getByLabel("Tên cửa hàng").fill("Cửa hàng OTP");
  await page.getByLabel("Quốc gia").selectOption("VN");
  await page.getByRole("button", { name: "Tạo cửa hàng" }).click();
  await expect(page).toHaveURL(/\/app\/dashboard/);
  await page.goto("/app/settings?tab=security");
  await expect(page.getByText("Mã qua email")).toBeVisible();
  await page.getByRole("button", { name: "Đăng xuất" }).click();
  await expect(page).not.toHaveURL(/\/app/);

  const again = await askForCode(page, email);
  // another browser that knows a used code gets nowhere
  const other = await browser.newContext({ locale: "vi-VN" });
  const thief = await other.newPage();
  await thief.goto("/login/verify");
  await expect(thief).toHaveURL(/\/login$/);
  await other.close();
  await tryCode(page, code === again ? wrong(again) : code);
  await expect(page.getByRole("alert").filter({ hasText: "Mã không đúng" })).toBeVisible();
  await tryCode(page, again);
  await expect(page.getByRole("heading", { level: 1, name: "Cửa hàng OTP" })).toBeVisible();
});

test("a new code replaces the earlier one", async ({ page }) => {
  await page.clock.install();
  const first = await askForCode(page, newEmail());
  // not at once: a countdown, which a reload does not shorten
  await expect(page.getByRole("button", { name: /^Gửi lại mã sau 0:5\d$/ })).toBeDisabled();
  await page.reload();
  await expect(page.getByRole("button", { name: /^Gửi lại mã sau 0:\d\d$/ })).toBeDisabled();
  await page.clock.fastForward(61_000);
  await page.getByRole("button", { name: "Gửi lại mã", exact: true }).click();
  await expect(page.getByText("Đã gửi mã mới")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Gửi lại mã sau/ })).toBeDisabled();
  const second = await shownCode(page);
  if (first !== second) {
    await tryCode(page, first);
    await expect(page.getByRole("alert").filter({ hasText: "Mã không đúng" })).toBeVisible();
  }
  await tryCode(page, second);
  await expect(page).toHaveURL(/\/onboarding/);
});

test("guessing is hopeless: five tries, then even the right code is refused, and there is no way around the page", async ({ page }) => {
  const email = newEmail();
  const code = await askForCode(page, email);
  // the address where Auth.js itself takes codes is closed, for a right code too
  for (const path of ["/api/auth/callback/email", "/api/auth/callback/email/"]) {
    const r = await page.request.get(`${path}?${new URLSearchParams({ email, token: code, callbackUrl: "/app" })}`);
    expect(r.status()).toBe(404);
  }
  expect((await page.request.get("/api/v1/stores")).status()).toBe(401);
  for (let i = 0; i < 5; i++) await tryCode(page, wrong(code));
  await tryCode(page, code);
  await expect(page.getByRole("alert").filter({ hasText: "thử quá nhiều lần" })).toBeVisible();
  expect((await page.request.get("/api/v1/stores")).status()).toBe(401);
});

test("an address that is no address gets no code", async ({ page }) => {
  await page.goto("/login");
  await page.locator("form").first().evaluate((f: HTMLFormElement) => (f.noValidate = true));
  await page.getByLabel("Email").fill('"a@evil.example"@b.example');
  await page.getByRole("button", { name: "Gửi mã đăng nhập" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Không gửi được mã" })).toBeVisible();
  // the normal way still works in the same browser
  await page.getByLabel("Email").fill(newEmail());
  await enterCode(page);
  await expect(page).toHaveURL(/\/onboarding/);
});
