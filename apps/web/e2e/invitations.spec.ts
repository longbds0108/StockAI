import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { enterCode } from "./sign-in";

/** A store asks a person, and the person decides. Every store and address here is SYNTHETIC. */
const address = (who: string) => `${who}-${randomUUID().slice(0, 8)}@e2e.local`;

async function signIn(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await enterCode(page);
}
async function newStore(page: Page, name: string) {
  await page.getByLabel("Tên cửa hàng").fill(name);
  await page.getByLabel("Quốc gia").selectOption("VN");
  await page.getByRole("button", { name: "Tạo cửa hàng" }).click();
  await expect(page).toHaveURL(/\/app\/setup/);
}
const secondPerson = async (page: Page) => (await page.context().browser()!.newContext({ locale: "vi-VN", viewport: page.viewportSize() })).newPage();

test("invitation (SYNTHETIC): a new person sees it first thing, joins, and is a member only then", async ({ page }, info) => {
  const store = `Tiệm mời ${randomUUID().slice(0, 4)}`;
  const email = address("nhan-vien");
  await signIn(page, address("chu"));
  await newStore(page, store);
  await page.goto("/app/settings?tab=team");
  await page.getByLabel("Mời thành viên bằng email").fill(email);
  await page.getByRole("button", { name: "Mời", exact: true }).click();
  await expect(page.getByText(`Đã mời ${email}`)).toBeVisible();
  await expect(page.getByText(/Chờ trả lời đến/)).toBeVisible();
  await expect(page.getByText("1 đang hoạt động")).toBeVisible();
  await page.screenshot({ path: info.outputPath("owner.png"), fullPage: true });

  const person = await secondPerson(page);
  await signIn(person, email);
  await expect(person).toHaveURL(/\/onboarding/);
  const notice = person.getByTestId("invitations");
  await expect(notice.getByText(`${store} mời bạn làm Nhân viên`)).toBeVisible();
  expect(await person.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await person.screenshot({ path: info.outputPath("person.png"), fullPage: true });
  await notice.getByRole("button", { name: "Tham gia" }).click();
  await expect(person).toHaveURL(/\/app\/dashboard/);
  await expect(person.getByTestId("invitations")).toHaveCount(0);

  await page.reload();
  await expect(page.getByText(/Chờ trả lời đến/)).toHaveCount(0);
  await expect(page.getByText("2 đang hoạt động")).toBeVisible();
  await person.context().close();
});

test("invitation (SYNTHETIC): a person with a store of their own declines it in the app, and the store can take one back", async ({ page }, info) => {
  const email = address("ban");
  const person = await secondPerson(page);
  await signIn(person, email);
  await newStore(person, "Tiệm của bạn");

  await signIn(page, address("chu"));
  await newStore(page, "Tiệm lạ");
  const invite = async () => {
    await page.goto("/app/settings?tab=team");
    await page.getByLabel("Mời thành viên bằng email").fill(email);
    await page.getByRole("button", { name: "Mời", exact: true }).click();
    await expect(page.getByText(/Chờ trả lời đến/)).toBeVisible();
  };
  await invite();
  await person.goto("/app/dashboard");
  const notice = person.getByTestId("invitations");
  await expect(notice.getByText("Tiệm lạ mời bạn làm Nhân viên")).toBeVisible();
  await person.screenshot({ path: info.outputPath("in-app.png") });
  await notice.getByRole("button", { name: "Từ chối" }).click();
  await expect(person.getByText("Đã từ chối lời mời")).toBeVisible();
  await expect(notice).toHaveCount(0);

  await invite();
  await page.getByRole("button", { name: "Hủy lời mời" }).click();
  await expect(page.getByText("Đã hủy lời mời")).toBeVisible();
  await person.goto("/app/dashboard");
  await expect(person.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(notice).toHaveCount(0);
  await person.context().close();
});
