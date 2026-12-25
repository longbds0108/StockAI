import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

test("login page offers email, Google and passkey", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByLabel("Email")).toBeVisible();
  await expect(page.getByRole("button", { name: "Tiếp tục với Google" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Đăng nhập bằng passkey" })).toBeVisible();
});

test("signed-out visitors cannot register a passkey (pre-hijacking guard)", async ({ request }) => {
  const reg = await request.get("/api/auth/webauthn-options/passkey?action=register&email=victim@e2e.local");
  expect(reg.status()).toBe(403);
  const implicit = await request.get("/api/auth/webauthn-options/passkey?email=new@e2e.local");
  expect(implicit.status()).toBe(403);
  const auth = await request.get("/api/auth/webauthn-options/passkey?action=authenticate");
  expect(auth.status()).toBe(200);
  expect((await auth.json()).action).toBe("authenticate");
});

test("add a passkey in settings, then sign in with it", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "virtual authenticator flow runs once");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });

  const email = `pk-${randomUUID().slice(0, 8)}@e2e.local`;
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Gửi liên kết đăng nhập" }).click();
  await page.getByRole("link", { name: "Mở liên kết đăng nhập" }).click();
  await page.getByLabel("Tên cửa hàng").fill("Cửa hàng Passkey");
  await page.getByLabel("Quốc gia").selectOption("VN");
  await page.getByLabel("Tiền tệ của cửa hàng").selectOption("VND");
  await page.getByRole("button", { name: "Tạo cửa hàng" }).click();
  await expect(page).toHaveURL(/\/app\/dashboard/);

  await page.goto("/app/settings?tab=security");
  await page.getByRole("button", { name: "Thêm passkey" }).click();
  await expect(page.getByText("Passkey 1", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Đăng xuất" }).click();
  await expect(page).not.toHaveURL(/\/app/);
  await page.goto("/login");
  await page.getByRole("button", { name: "Đăng nhập bằng passkey" }).click();
  await expect(page).toHaveURL(/\/app\/dashboard/);
  await expect(page.getByRole("heading", { level: 1, name: "Cửa hàng Passkey" })).toBeVisible();
});
