import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import sharp from "sharp";
import { enterCode } from "./sign-in";

/**
 * M3 hardening end to end (ADR-003). Every product, supplier, order and file here is SYNTHETIC ("(SYNTHETIC)" in the
 * names; the image is a plain generated card). Setup goes through the real API; the owner acts through the real
 * pages. Nothing here touches a wallet, a contract or an external service.
 */

const plusDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

async function newStore(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(`hd-${randomUUID().slice(0, 8)}@e2e.local`);
  await enterCode(page);
  await page.getByLabel("Tên cửa hàng").fill("Nhập hàng hardening E2E");
  await page.getByLabel("Quốc gia").selectOption("VN");
  await page.getByRole("button", { name: "Tạo cửa hàng" }).click();
  await expect(page).toHaveURL(/\/app\/setup/);
  const storeId = (await (await page.request.get("/api/v1/stores")).json()).data[0].id as string;
  return { storeId, origin: new URL(page.url()).origin };
}

async function call(req: APIRequestContext, origin: string, method: "GET" | "POST" | "PATCH", url: string, data?: unknown, ifMatch?: number, bearer?: string) {
  const headers: Record<string, string> = { origin, ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) };
  if (method !== "GET") headers["idempotency-key"] = randomUUID();
  if (ifMatch) headers["if-match"] = String(ifMatch);
  const r =
    method === "GET" ? await req.get(url, { headers }) : method === "PATCH" ? await req.patch(url, { headers, data }) : await req.post(url, { headers, data });
  const body = await r.json().catch(() => null);
  return { status: r.status(), data: body?.data, error: body?.error };
}

/** a PNG that looks like a delivery card; synthetic text only */
async function deliveryCardPng() {
  const svg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#ffffff"/><text x="16" y="60" font-size="22" font-family="sans-serif">Phiếu giao (SYNTHETIC)</text><text x="16" y="100" font-size="18" font-family="sans-serif">Số lượng: 6</text></svg>`,
  );
  return sharp(svg).png().toBuffer();
}

/** product, supplier, confirmed quote, submitted order; owner approves in the app; supplier answers via API */
async function approvedAndConfirmed(page: Page, qty: number, sku: string) {
  const { storeId, origin } = await newStore(page);
  const req = page.request;
  const product = await call(req, origin, "POST", `/api/v1/stores/${storeId}/products`, { sku, name: `Nước thử ${sku} (SYNTHETIC)`, baseUnit: "lon", packSize: 1, leadDays: 2 });
  expect(product.status).toBe(201);
  const supplier = await call(req, origin, "POST", `/api/v1/stores/${storeId}/suppliers`, { name: `NCC ${sku} (SYNTHETIC)`, phone: "0900000002", preferredChannel: "PHONE" });
  expect(supplier.status).toBe(201);
  const quote = await call(req, origin, "POST", `/api/v1/stores/${storeId}/quotes`, {
    supplierId: supplier.data.id,
    expiresAt: `${plusDays(30)}T23:59:59+07:00`,
    shippingFeeMinor: "0",
    lines: [{ productId: product.data.id, unitPriceMinor: "900000", moqUnits: 1, leadDays: 2 }],
  });
  expect(quote.status).toBe(201);
  const qd = await call(req, origin, "GET", `/api/v1/stores/${storeId}/quotes/${quote.data.id}`);
  expect((await call(req, origin, "POST", `/api/v1/stores/${storeId}/quotes/${quote.data.id}/confirm`, {}, qd.data.version)).status).toBe(200);
  const created = await call(req, origin, "POST", `/api/v1/stores/${storeId}/orders`, {
    supplierId: supplier.data.id,
    quoteId: quote.data.id,
    lines: [{ productId: product.data.id, qtyOrdered: qty }],
    expectedDeliveryDate: plusDays(3),
  });
  expect(created.status).toBe(201);
  const orderId = created.data.id as string;
  const submitted = await call(req, origin, "POST", `/api/v1/stores/${storeId}/orders/${orderId}/submit`, {}, created.data.version);
  expect(submitted.status).toBe(200);
  await page.goto(`/app/orders/${orderId}`);
  await page.getByRole("button", { name: "Duyệt đơn này" }).click();
  await expect(page.getByText("Đã duyệt · chờ nhà cung cấp").first()).toBeVisible();
  const link = await call(req, origin, "POST", `/api/v1/stores/${storeId}/orders/${orderId}/supplier-link`, {});
  expect(link.status).toBe(201);
  const token = (link.data.url as string).split("#").pop()!;
  const answered = await call(req, origin, "POST", "/api/v1/supplier-links", { decision: "CONFIRMED" }, undefined, token);
  expect(answered.status).toBe(200);
  return { storeId, origin, orderId, token, productId: product.data.id as string };
}

test("evidence (M3, SYNTHETIC): a photo is uploaded from the order page, recorded with its hash, and can be opened", async ({ page }) => {
  const { orderId } = await approvedAndConfirmed(page, 6, "EV-1");
  await page.goto(`/app/orders/${orderId}`);
  await expect(page.getByText("Nhà cung cấp đã xác nhận").first()).toBeVisible();

  await page.getByText("Bằng chứng giao hàng", { exact: true }).click();
  await page.locator("#ev-file").setInputFiles({ name: "giao-hang.png", mimeType: "image/png", buffer: await deliveryCardPng() });
  await expect(page.getByText(/Đã chọn: giao-hang\.png/)).toBeVisible();
  await page.getByRole("button", { name: "Thêm vào hồ sơ giao hàng" }).click();
  await expect(page.getByText("Đã thêm bằng chứng giao hàng")).toBeVisible();
  // the list item, not the option in the kind selector
  await expect(page.locator("li", { hasText: "Ảnh giao hàng" }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Tải về" }).first()).toBeVisible();
  await expect(page.getByText(/sha256 [0-9a-f]{16}/).first()).toBeVisible();
  await expect(page.getByText(/hash bản ghi [0-9a-f]{16}/).first()).toBeVisible();
});

test("supplier link (SYNTHETIC): the answered link still opens the order, until the store takes it back", async ({ page }) => {
  const { orderId, token } = await approvedAndConfirmed(page, 5, "LK-1");
  const supplierPage = await page.context().browser()!.newContext({ locale: "vi-VN" }).then((c) => c.newPage());
  await supplierPage.goto(`/supplier#${token}`);
  await expect(supplierPage.getByText("Bạn có thể mở lại liên kết này để xem đơn.")).toBeVisible();

  await page.goto(`/app/orders/${orderId}`);
  await page.getByTestId("order-more").locator("summary").first().click();
  await page.getByRole("button", { name: "Thu hồi liên kết đang dùng" }).click();
  await expect(page.getByText("Đã thu hồi liên kết")).toBeVisible();
  await expect(page.getByRole("button", { name: "Thu hồi liên kết đang dùng" })).toHaveCount(0);

  await supplierPage.reload();
  await expect(supplierPage.getByText("Bạn có thể mở lại liên kết này để xem đơn.")).toHaveCount(0);
  await expect(supplierPage.getByText("LK-1")).toHaveCount(0);
  await supplierPage.context().close();
});

test("review (M3, SYNTHETIC): a partly received order goes under review, blocks receiving, and resumes", async ({ page }) => {
  const { orderId, productId, storeId, origin } = await approvedAndConfirmed(page, 10, "RV-1");
  const order = await call(page.request, origin, "GET", `/api/v1/stores/${storeId}/orders/${orderId}`);
  const lineId = order.data.lines[0].id as string;
  const partial = await call(page.request, origin, "POST", `/api/v1/stores/${storeId}/orders/${orderId}/receipts`, {
    deliveryRef: "PGH-RV-1",
    lines: [{ orderLineId: lineId, qtyGood: 4 }],
  });
  expect(partial.status).toBe(201);
  expect(productId).toBeTruthy();

  await page.goto(`/app/orders/${orderId}`);
  await expect(page.getByText("Đã nhận một phần").first()).toBeVisible();
  await page.getByText("Lựa chọn khác").click();
  await page.getByRole("button", { name: "Đưa vào kiểm tra lại" }).click();
  // the reason is asked for where it is needed, and nothing happens without one
  const confirm = page.getByRole("alertdialog");
  await expect(confirm.getByRole("button", { name: "Đưa vào kiểm tra lại" })).toBeDisabled();
  await confirm.getByRole("textbox").fill("Hàng về thiếu, chờ NCC xác nhận");
  await confirm.getByRole("button", { name: "Đưa vào kiểm tra lại" }).click();
  await expect(page.getByText("Cần kiểm tra lại").first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Ghi nhận hàng nhập" })).toHaveCount(0);

  await page.getByRole("button", { name: "Mở lại nhận hàng" }).click();
  await expect(page.getByText("Đã nhận một phần").first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Ghi nhận hàng nhập" })).toBeVisible();
});

test("supplier and draft (M3, SYNTHETIC): the supplier details and a draft's quantities can be edited in the app", async ({ page }) => {
  const { storeId, origin } = await newStore(page);
  const req = page.request;
  const product = await call(req, origin, "POST", `/api/v1/stores/${storeId}/products`, { sku: "ED-1", name: "Sữa thử (SYNTHETIC)", baseUnit: "hộp", packSize: 1, leadDays: 2 });
  const supplier = await call(req, origin, "POST", `/api/v1/stores/${storeId}/suppliers`, { name: "NCC sửa (SYNTHETIC)", phone: "0900000003", preferredChannel: "PHONE" });
  const quote = await call(req, origin, "POST", `/api/v1/stores/${storeId}/quotes`, {
    supplierId: supplier.data.id,
    expiresAt: `${plusDays(30)}T23:59:59+07:00`,
    shippingFeeMinor: "0",
    lines: [{ productId: product.data.id, unitPriceMinor: "1200000", moqUnits: 1, leadDays: 2 }],
  });
  const qd = await call(req, origin, "GET", `/api/v1/stores/${storeId}/quotes/${quote.data.id}`);
  await call(req, origin, "POST", `/api/v1/stores/${storeId}/quotes/${quote.data.id}/confirm`, {}, qd.data.version);
  const draft = await call(req, origin, "POST", `/api/v1/stores/${storeId}/orders`, {
    supplierId: supplier.data.id,
    quoteId: quote.data.id,
    lines: [{ productId: product.data.id, qtyOrdered: 3 }],
    expectedDeliveryDate: plusDays(3),
  });
  expect(draft.status).toBe(201);

  // supplier details: change the phone number in the app
  await page.goto(`/app/suppliers/${supplier.data.id}`);
  await page.getByText("Thông tin nhà cung cấp", { exact: true }).click();
  // submit with Enter from the field: on small screens the fixed bottom bar covers the save button
  await page.getByLabel("Số điện thoại").first().fill("0900000099");
  await page.getByLabel("Số điện thoại").first().press("Enter");
  await expect(page.getByText("Đã lưu thông tin nhà cung cấp")).toBeVisible();

  // draft order: change the quantity in the app; the revision moves on
  await page.goto(`/app/orders/${draft.data.id}`);
  await page.getByText("Lựa chọn khác").click();
  await page.getByLabel("Số lượng Sữa thử (SYNTHETIC)").fill("8");
  await page.getByLabel("Số lượng Sữa thử (SYNTHETIC)").press("Enter");
  await expect(page.getByText("Đã lưu đơn nháp")).toBeVisible();
  await page.reload();
  await page.getByText("Lựa chọn khác").click();
  await expect(page.getByLabel("Số lượng Sữa thử (SYNTHETIC)")).toHaveValue("8");
});
