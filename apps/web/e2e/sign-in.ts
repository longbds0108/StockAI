import { expect, type Page } from "@playwright/test";

/** the sign-in code, as the local page shows it because there is no email service */
export const shownCode = async (page: Page) => (await page.getByTestId("dev-code").innerText()).trim();

/** The rest of a sign-in once the address is filled in: ask for the code, read it, type it. Works in both languages. */
export async function enterCode(page: Page) {
  await page.getByRole("button", { name: /^(Gửi mã đăng nhập|Send code)$/ }).click();
  await expect(page).toHaveURL(/\/login\/verify/);
  await page.locator("#code").fill(await shownCode(page));
  await page.getByRole("button", { name: /^(Đăng nhập|Sign in)$/ }).click();
  await expect(page).not.toHaveURL(/\/login/);
}
