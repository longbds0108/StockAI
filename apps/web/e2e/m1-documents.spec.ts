import { randomBytes, randomUUID } from "node:crypto";
import sharp from "sharp";
import { expect, test, type Page } from "@playwright/test";
import { makeBlankPdf, makeTextPdf, SYNTHETIC_INVOICE_LINES } from "@stockai/documents/fixtures";

async function newStoreWithCatalog(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(`doc-${randomUUID().slice(0, 8)}@e2e.local`);
  await page.getByRole("button", { name: "Gửi liên kết đăng nhập" }).click();
  await page.getByRole("link", { name: "Mở liên kết đăng nhập" }).click();
  await page.getByLabel("Tên cửa hàng").fill("Chứng từ E2E");
  await page.getByLabel("Quốc gia").selectOption("VN");
  await page.getByLabel("Tiền tệ của cửa hàng").selectOption("VND");
  await page.getByRole("button", { name: "Tạo cửa hàng" }).click();
  await expect(page).toHaveURL(/\/app\/dashboard/);
  const storeId = (await (await page.request.get("/api/v1/stores")).json()).data[0].id as string;
  const origin = new URL(page.url()).origin;
  for (const [sku, name, baseUnit, packSize] of [
    ["COCA-330", "Coca-Cola lon 330ml", "lon", 24],
    ["HH-01", "Mì Hảo Hảo tôm chua cay", "gói", 30],
    ["AQ-500", "Nước suối Aquafina 500ml", "chai", 24],
  ] as const) {
    const r = await page.request.post(`/api/v1/stores/${storeId}/products`, { headers: { origin, "idempotency-key": randomUUID() }, data: { sku, name, baseUnit, packSize } });
    expect(r.status()).toBe(201);
  }
  return { storeId, origin };
}

/** Spec §4: upload → OCR draft (real worker) → review next to the original → confirm → stock. */
test("invoice PDF: draft, correct, confirm into stock; duplicate refused", async ({ page }) => {
  await newStoreWithCatalog(page);
  await page.goto("/app/documents");
  await expect(page.getByRole("button", { name: "Chụp hóa đơn", exact: true })).toBeVisible();
  await expect(page.locator("#doc-camera")).toHaveAttribute("capture", "environment");

  const pdf = Buffer.from(makeTextPdf(SYNTHETIC_INVOICE_LINES));
  await page.locator("#doc-file").setInputFiles({ name: "hoa-don-synthetic.pdf", mimeType: "application/pdf", buffer: pdf });
  await expect(page).toHaveURL(/\/app\/documents\/[0-9a-f-]{36}$/);
  const docUrl = page.url();

  // the worker reads it; the page refreshes itself
  await expect(page.getByRole("heading", { name: "Thông tin hóa đơn" })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByLabel("Số hóa đơn")).toHaveValue("SYN-0042");
  await expect(page.getByTestId("review-line")).toHaveCount(3);
  await expect(page.locator("iframe[title='Chứng từ PDF']")).toBeVisible();

  // products were matched and units suggested (2 thùng × 24 lon)
  const first = page.getByTestId("review-line").first();
  await expect(first.getByLabel("Sản phẩm trong cửa hàng")).toHaveValue(/[0-9a-f-]{36}/);
  await expect(first.getByText("Nhập kho: 48")).toBeVisible();

  // the person corrects the count: 3 thùng
  await first.getByLabel("Số lượng").fill("3");
  await expect(first.getByText("Nhập kho: 72")).toBeVisible();
  await page.getByRole("button", { name: "Xác nhận nhập kho" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Xác nhận nhập kho?" });
  await expect(dialog.getByText("+72 lon")).toBeVisible();
  await dialog.getByRole("button", { name: "Nhập kho" }).click();
  await expect(page.getByText("Đã nhập kho", { exact: true })).toBeVisible();

  await page.goto("/app/inventory");
  await expect(page.getByText("72", { exact: true }).filter({ visible: true }).first()).toBeVisible();

  // the same file again is recognised
  await page.goto("/app/documents");
  await page.locator("#doc-file").setInputFiles({ name: "lan-2.pdf", mimeType: "application/pdf", buffer: pdf });
  await expect(page.getByText("File này đã được tải lên trước đó.")).toBeVisible();
  await page.getByRole("link", { name: "Mở chứng từ đã có" }).click();
  await expect(page).toHaveURL(docUrl);
});

test("unreadable document: clear reason, manual entry next to the original", async ({ page }) => {
  await newStoreWithCatalog(page);
  await page.goto("/app/documents");
  await page.locator("#doc-file").setInputFiles({ name: "scan.pdf", mimeType: "application/pdf", buffer: Buffer.from(makeBlankPdf()) });
  await expect(page.getByText("Không đọc được chứng từ")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/PDF là bản scan/)).toBeVisible();
  await page.getByRole("button", { name: "Nhập tay" }).click();
  await expect(page.getByRole("heading", { name: "Thông tin hóa đơn" })).toBeVisible();
  await page.getByRole("button", { name: "Thêm dòng" }).click();
  const line = page.getByTestId("review-line").first();
  await line.getByLabel(/Tên trên hóa đơn/).fill("Coca thùng");
  await line.getByLabel("Sản phẩm trong cửa hàng").selectOption({ label: "Coca-Cola lon 330ml · COCA-330" });
  await line.getByLabel("Số lượng").fill("1");
  await line.getByLabel("Đơn vị (HĐ)").fill("thùng");
  await line.getByLabel(/mỗi thùng/).fill("24");
  await page.getByRole("button", { name: "Xác nhận nhập kho" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Nhập kho" }).click();
  await expect(page.getByText("Đã nhập kho", { exact: true })).toBeVisible();
});

test("rejects a file that is not an invoice image or PDF", async ({ page }) => {
  await newStoreWithCatalog(page);
  await page.goto("/app/documents");
  await page.locator("#doc-file").setInputFiles({ name: "hoa-don.pdf", mimeType: "application/pdf", buffer: Buffer.from("<html>not a pdf</html>") });
  await expect(page.locator(".alert-error")).toContainText("Chỉ nhận ảnh JPG, PNG, WEBP hoặc file PDF.");
});

test("daily sales without POS deduct stock", async ({ page }) => {
  const { storeId, origin } = await newStoreWithCatalog(page);
  const items = (await (await page.request.get(`/api/v1/stores/${storeId}/inventory`)).json()).data as { productId: string; sku: string }[];
  const coca = items.find((i) => i.sku === "COCA-330")!;
  await page.request.post(`/api/v1/stores/${storeId}/inventory/counts`, { headers: { origin, "idempotency-key": randomUUID() }, data: { productId: coca.productId, countedQty: 30, expectedVersion: 0 } });

  await page.goto("/app/sales");
  await page.getByRole("button", { name: "Ghi số bán" }).click();
  const drawer = page.getByRole("dialog", { name: "Ghi số bán trong ngày" });
  await drawer.getByLabel(/Coca-Cola lon 330ml/).fill("7");
  await drawer.getByRole("button", { name: "Ghi số bán (1 sản phẩm)" }).click();
  await expect(drawer).toBeHidden();
  await expect(page.getByText("Ghi tay").filter({ visible: true }).first()).toBeVisible();
  await page.goto(`/app/inventory/${coca.productId}`);
  await expect(page.getByText("23", { exact: true }).filter({ visible: true }).first()).toBeVisible();
});

test("empty store: onboarding offers three ways to start", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill(`onb-${randomUUID().slice(0, 8)}@e2e.local`);
  await page.getByRole("button", { name: "Gửi liên kết đăng nhập" }).click();
  await page.getByRole("link", { name: "Mở liên kết đăng nhập" }).click();
  await page.getByLabel("Tên cửa hàng").fill("Cửa hàng trống");
  await page.getByLabel("Quốc gia").selectOption("VN");
  await page.getByLabel("Tiền tệ của cửa hàng").selectOption("VND");
  await page.getByRole("button", { name: "Tạo cửa hàng" }).click();
  await expect(page).toHaveURL(/\/app\/dashboard/);
  const start = page.getByRole("region", { name: "Bắt đầu" });
  await expect(start.getByRole("link", { name: /Thêm từng sản phẩm/ })).toHaveAttribute("href", "/app/products?new=1");
  await expect(start.getByRole("link", { name: /Nhập danh mục từ CSV/ })).toHaveAttribute("href", "/app/inventory/import");
  await start.getByRole("link", { name: /Chụp hóa đơn nhập hàng/ }).click();
  await expect(page).toHaveURL(/\/app\/documents$/);
  await expect(page.getByText("Chưa có chứng từ")).toBeVisible();
});

/** Vercel refuses request bodies over 4.5 MB: such a file asks for a direct upload first (ADR-004). */
test("a photo above 4 MB uses the large-file path; with local storage it falls back to the normal upload", async ({ page }) => {
  await newStoreWithCatalog(page);
  await page.goto("/app/documents");
  const noise = await sharp(randomBytes(1500 * 1200 * 3), { raw: { width: 1500, height: 1200, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer();
  expect(noise.length).toBeGreaterThan(4.5 * 1024 * 1024);
  const asked = page.waitForResponse((r) => /\/stores\/[^/]+\/uploads$/.test(r.url()) && r.request().method() === "POST");
  await page.locator("#doc-file").setInputFiles({ name: "anh-lon-synthetic.png", mimeType: "image/png", buffer: noise });
  expect((await (await asked).json()).data.mode).toBe("multipart");
  await expect(page).toHaveURL(/\/app\/documents\/[0-9a-f-]{36}$/);
});
