import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { enterCode } from "./sign-in";

const MOVEMENTS = "**/api/v1/stores/*/inventory/movements";

/** A new store with one product that has 30 in stock, and its movement drawer filled in with 5 goods in. */
async function openMovement(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(`truck-${randomUUID().slice(0, 8)}@e2e.local`);
  await enterCode(page);
  await page.getByLabel("Tên cửa hàng").fill("Xe tải E2E");
  await page.getByLabel("Quốc gia").selectOption("VN");
  await page.getByRole("button", { name: "Tạo cửa hàng" }).click();
  await expect(page).toHaveURL(/\/app\/setup/);
  const store = (await (await page.request.get("/api/v1/stores")).json()).data[0].id as string;
  const write = (path: string, data: unknown) => page.request.post(`/api/v1/stores/${store}/${path}`, { headers: { origin: new URL(page.url()).origin, "idempotency-key": randomUUID() }, data });
  const made = await write("products", { name: "Trà xanh", sku: "TX-01", baseUnit: "chai" });
  expect(made.status(), await made.text()).toBe(201);
  const productId = (await made.json()).data.id as string;
  expect((await write("inventory/movements", { productId, type: "OPENING", qty: 30 })).ok()).toBe(true);
  await page.goto("/app/inventory");
  await page.getByRole("button", { name: "Ghi nhận" }).filter({ visible: true }).first().click();
  const drawer = page.getByRole("dialog", { name: "Trà xanh" });
  await drawer.getByLabel(/Số lượng/).fill("5");

  return { drawer, truck: page.getByTestId("truck") };
}

test("the truck waits for the server's answer, and one press is one request", async ({ page }) => {
  const { drawer, truck } = await openMovement(page);
  let answer = () => {};
  const held = new Promise<void>((go) => (answer = go));
  let requests = 0;
  await page.route(MOVEMENTS, async (route) => {
    requests++;
    await held;
    await route.continue();
  });
  await drawer.getByRole("button", { name: "Ghi nhập hàng" }).click();
  await expect(truck).toHaveAttribute("data-step", "processing");
  await expect(truck).toContainText("Đang ghi hàng vào kho");
  await expect(truck).toContainText("TX-01");
  // longer than every movement of the truck: without an answer nothing is confirmed
  await page.waitForTimeout(2500);
  await expect(truck).toHaveAttribute("data-step", "processing");
  await expect(page.getByText("Đã nhập vào kho")).toHaveCount(0);
  await drawer.getByLabel(/Số lượng/).press("Enter");
  expect(requests).toBe(1);

  answer();
  await expect(truck).toHaveAttribute("data-step", "success");
  await expect(truck).toContainText("Đã nhập vào kho");
  await expect(truck).toContainText("Đã ghi nhập hàng 5 chai");
  await expect(drawer).toBeHidden();
  // it goes away on its own, and the page shows the new figure
  await expect(truck).toHaveCount(0);
  await expect(page.getByText("35", { exact: true }).filter({ visible: true }).first()).toBeVisible();
  expect(requests).toBe(1);
});

test("a lost answer can be sent again and is recorded once; a refusal is only said", async ({ page }) => {
  const { drawer, truck } = await openMovement(page);
  const keys: string[] = [];
  let mode: "lost" | "through" | "refused" = "lost";
  await page.route(MOVEMENTS, async (route) => {
    keys.push(route.request().headers()["idempotency-key"]!);
    if (mode === "through") return route.continue();
    if (mode === "refused") return route.fulfill({ status: 409, json: { error: { code: "INSUFFICIENT_STOCK", message: "" } } });
    // the server did the work, but its answer never arrives
    await route.fetch();
    await route.abort();
  });
  await drawer.getByRole("button", { name: "Ghi nhập hàng" }).click();
  await expect(truck).toHaveAttribute("data-step", "error");
  await expect(truck.getByRole("alert")).toHaveText("Không kết nối được máy chủ. Kiểm tra mạng và thử lại.");
  mode = "through";
  await truck.getByRole("button", { name: "Thử lại" }).click();
  await expect(truck).toHaveAttribute("data-step", "success");
  expect(keys).toHaveLength(2);
  expect(keys[1]).toBe(keys[0]);
  await expect(page.getByText("35", { exact: true }).filter({ visible: true }).first()).toBeVisible();

  mode = "refused";
  await page.getByRole("button", { name: "Ghi nhận" }).filter({ visible: true }).first().click();
  await drawer.getByLabel(/Số lượng/).fill("7");
  await drawer.getByRole("button", { name: "Ghi nhập hàng" }).click();
  await expect(truck).toHaveAttribute("data-step", "error");
  await expect(truck.getByRole("alert")).toContainText("Không đủ tồn kho");
  await expect(truck.getByRole("button")).toHaveCount(0);
  // the form keeps what was typed and says it too
  await expect(drawer.getByRole("alert")).toContainText("Không đủ tồn kho");
  await expect(drawer.getByLabel(/Số lượng/)).toHaveValue("7");
});

test("without motion the truck still tells the same", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { drawer, truck } = await openMovement(page);
  await drawer.getByRole("button", { name: "Ghi nhập hàng" }).click();
  await expect(truck).toContainText("Đã ghi nhập hàng 5 chai");
  expect(await truck.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
});

test("the truck opens the app once, and a page that needs long shows it until it is there", async ({ page }) => {
  await openMovement(page);
  await page.keyboard.press("Escape");
  const waiting = page.getByTestId("page-truck");
  let wait = 0;
  await page.route("**/app/forecast/recommendations*", async (route) => {
    await new Promise((go) => setTimeout(go, wait));
    await route.continue();
  });
  wait = 2500;
  await page.getByRole("link", { name: "Dự báo" }).filter({ visible: true }).first().click();
  await expect(waiting).toBeVisible();
  // not before a moment has passed: most pages are there by then
  expect(await waiting.evaluate((el) => (el.getAnimations()[0]?.effect as KeyframeEffect | undefined)?.getTiming().delay)).toBe(600);
  await expect(page).toHaveURL(/\/app\/forecast\/recommendations/);
  await expect(waiting).toHaveCount(0);
  await expect(page.getByTestId("opening")).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("opening")).toHaveCount(1);
  // it never stands in the way, and it is gone by itself
  await page.getByRole("link", { name: "Kho hàng" }).filter({ visible: true }).first().click();
  await expect(page).toHaveURL(/\/app\/inventory/);
  await expect(page.getByTestId("opening")).toHaveCount(0);
});
