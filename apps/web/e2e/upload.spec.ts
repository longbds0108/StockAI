import { randomBytes, randomUUID } from "node:crypto";
import sharp from "sharp";
import { expect, test, type Page, type Route } from "@playwright/test";
import { makeTextPdf, SYNTHETIC_INVOICE_LINES } from "@stockai/documents/fixtures";
import { enterCode } from "./sign-in";

const POST_DOCUMENT = /\/api\/v1\/stores\/[^/]+\/documents$/;
const pdf = () => ({ name: "hoa-don-synthetic.pdf", mimeType: "application/pdf", buffer: Buffer.from(makeTextPdf(SYNTHETIC_INVOICE_LINES)) });

async function documentsPage(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(`up-${randomUUID().slice(0, 8)}@e2e.local`);
  await enterCode(page);
  await page.getByLabel("Tên cửa hàng").fill("Tải lên E2E");
  await page.getByLabel("Quốc gia").selectOption("VN");
  await page.getByRole("button", { name: "Tạo cửa hàng" }).click();
  await expect(page).toHaveURL(/\/app\/setup/);
  await page.goto("/app/documents");
  const dialog = page.getByRole("dialog", { name: "Tải hóa đơn nhập hàng" });
  return { dialog, done: dialog.getByRole("button", { name: "Xong" }), check: dialog.getByTestId("upload-check"), choose: (f = pdf()) => page.locator("#doc-file").setInputFiles(f) };
}

/** Holds the request until it is let go, so that the time before the server's answer can be looked at. */
async function holdUpload(page: Page) {
  let go = () => {};
  const held = new Promise<void>((resolve) => (go = resolve));
  await page.route(POST_DOCUMENT, async (route: Route) => {
    if (route.request().method() !== "POST") return route.continue();
    await held;
    await route.continue().catch(() => undefined); // cancelled meanwhile
  });
  return go;
}

test("success is shown only after the server has confirmed the file", async ({ page }) => {
  const { dialog, done, check, choose } = await documentsPage(page);
  const go = await holdUpload(page);
  await choose();
  await expect(dialog.getByText("hoa-don-synthetic.pdf")).toBeVisible();
  // longer than the whole animation takes
  await page.waitForTimeout(3500);
  await expect(check).toHaveCount(0);
  await expect(done).toBeDisabled();
  go();
  await expect(check).toBeVisible();
  await expect(dialog.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100");
  await expect(dialog.getByRole("status")).toContainText("Đã tải lên");
  // a second file right away
  await dialog.getByRole("button", { name: "Tải hóa đơn khác" }).click();
  await expect(done).toBeDisabled();
  await choose({ ...pdf(), name: "file-2.pdf", buffer: Buffer.from(makeTextPdf(["SYNTHETIC", "file 2"])) });
  await done.click();
  await expect(page).toHaveURL(/\/app\/documents\/[0-9a-f-]{36}$/);
});

test("the figures follow the bytes that were really sent", async ({ page }) => {
  const { dialog, check, choose } = await documentsPage(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: 500 * 1024 });
  const photo = await sharp(randomBytes(1000 * 900 * 3), { raw: { width: 1000, height: 900, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer();
  const from = Date.now();
  await choose({ name: "anh-synthetic.png", mimeType: "image/png", buffer: photo });
  const bar = dialog.getByRole("progressbar");
  await expect.poll(async () => Number(await bar.getAttribute("aria-valuenow")), { intervals: [50] }).toBeGreaterThan(5);
  const shown = Number(await bar.getAttribute("aria-valuenow"));
  const seconds = (Date.now() - from) / 1000;
  // 2.6 MB at 500 KB/s: the screen may never be ahead of what the line can carry
  expect((shown / 100) * photo.length).toBeLessThan((seconds + 1) * 500 * 1024);
  await expect(check).toHaveCount(0);
  await expect(check).toBeVisible();
  expect((Date.now() - from) / 1000).toBeGreaterThan(3);
});

test("cancel stops the upload; a lost connection can be tried again", async ({ page }) => {
  const { dialog, done, check, choose } = await documentsPage(page);
  const go = await holdUpload(page);
  const stopped = page.waitForEvent("requestfailed", (r) => POST_DOCUMENT.test(r.url()));
  await choose();
  await page.keyboard.press("Escape"); // a stray key does not stop it
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Hủy" }).click();
  await stopped;
  await expect(dialog.getByText(/Đã hủy tải lên/)).toBeVisible();
  await expect(check).toHaveCount(0);
  go();
  await page.unrouteAll({ behavior: "ignoreErrors" });

  await page.route(POST_DOCUMENT, (route) => route.abort("connectionfailed"), { times: 1 });
  await choose({ ...pdf(), buffer: Buffer.from(makeTextPdf(["SYNTHETIC", "retry"])) });
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(done).toHaveCount(0);
  await dialog.getByRole("button", { name: "Thử lại" }).click();
  await expect(check).toBeVisible();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(done).toBeEnabled();
});

test("a refused file offers another file, not the same one again", async ({ page }) => {
  const { dialog, choose } = await documentsPage(page);
  await choose({ name: "hoa-don.pdf", mimeType: "application/pdf", buffer: Buffer.from("<html>not a pdf</html>") });
  await expect(dialog.getByRole("alert")).toContainText("Chỉ nhận ảnh JPG, PNG, WEBP hoặc file PDF.");
  await expect(dialog.getByRole("button", { name: "Thử lại" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Chọn file khác" }).click();
  await expect(dialog.getByRole("button", { name: "Chụp hóa đơn", exact: true })).toBeVisible();
});

test("a file chosen before the page is ready is sent once", async ({ page }) => {
  const { dialog, check, choose } = await documentsPage(page);
  let posts = 0;
  page.on("request", (r) => void (r.method() === "POST" && POST_DOCUMENT.test(r.url()) && posts++));
  // the scripts wait until the file is there
  let ready = () => {};
  const chosen = new Promise<void>((resolve) => (ready = resolve));
  await page.route(/\/_next\/static\/.*\.js/, async (route) => {
    await chosen;
    await route.continue();
  });
  await page.reload({ waitUntil: "commit" });
  await choose();
  ready();
  await expect(check).toBeVisible();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  expect(posts).toBe(1);
});

test("reduced motion: the same steps without moving pixels", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { dialog, done, check, choose } = await documentsPage(page);
  await choose();
  await expect(check).toBeVisible();
  expect(await check.locator("span").evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
  await expect(dialog.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100");
  await done.click();
  await expect(page).toHaveURL(/\/app\/documents\/[0-9a-f-]{36}$/);
});
