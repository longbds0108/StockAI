import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/**
 * M3 end to end. Every product, supplier, price and order here is SYNTHETIC (named "(SYNTHETIC)" in the data).
 * Records are created through the real API and the owner acts through the real pages; the supplier answers
 * on the public link page without any account.
 */

const plusDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

async function newStore(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(`pr-${randomUUID().slice(0, 8)}@e2e.local`);
  await page.getByRole("button", { name: "Gửi liên kết đăng nhập" }).click();
  await page.getByRole("link", { name: "Mở liên kết đăng nhập" }).click();
  await page.getByLabel("Tên cửa hàng").fill("Nhập hàng E2E");
  await page.getByLabel("Quốc gia").selectOption("VN");
  await page.getByLabel("Tiền tệ của cửa hàng").selectOption("VND");
  await page.getByRole("button", { name: "Tạo cửa hàng" }).click();
  await expect(page).toHaveURL(/\/app\/dashboard/);
  const storeId = (await (await page.request.get("/api/v1/stores")).json()).data[0].id as string;
  return { storeId, origin: new URL(page.url()).origin };
}

async function call(req: APIRequestContext, origin: string, method: "GET" | "POST" | "PUT", url: string, data?: unknown, ifMatch?: number) {
  const headers: Record<string, string> = { origin };
  if (method !== "GET") headers["idempotency-key"] = randomUUID();
  if (ifMatch) headers["if-match"] = String(ifMatch);
  const r = method === "GET" ? await req.get(url, { headers }) : method === "PUT" ? await req.put(url, { headers, data }) : await req.post(url, { headers, data });
  const body = await r.json().catch(() => null);
  return { status: r.status(), data: body?.data, error: body?.error };
}

test("procurement (M3, SYNTHETIC): supplier without an account confirms through the link; the owner approves and receives in the app", async ({ page }) => {
  const { storeId, origin } = await newStore(page);
  const req = page.request;

  // a synthetic product and supplier, a confirmed quote, and a draft order
  const product = await call(req, origin, "POST", `/api/v1/stores/${storeId}/products`, { sku: "PR-SYN-1", name: "Nước ngọt (SYNTHETIC)", baseUnit: "lon", packSize: 1, leadDays: 2 });
  expect(product.status).toBe(201);
  const supplier = await call(req, origin, "POST", `/api/v1/stores/${storeId}/suppliers`, { name: "NCC thử nghiệm (SYNTHETIC)", phone: "0900000000", preferredChannel: "PHONE" });
  expect(supplier.status).toBe(201);
  const quote = await call(req, origin, "POST", `/api/v1/stores/${storeId}/quotes`, {
    supplierId: supplier.data.id,
    expiresAt: `${plusDays(30)}T23:59:59+07:00`,
    shippingFeeVnd: "0",
    lines: [{ productId: product.data.id, unitPriceVnd: "9000", moqUnits: 1, leadDays: 2 }],
  });
  expect(quote.status).toBe(201);
  const quoteDetail = await call(req, origin, "GET", `/api/v1/stores/${storeId}/quotes/${quote.data.id}`);
  const confirmed = await call(req, origin, "POST", `/api/v1/stores/${storeId}/quotes/${quote.data.id}/confirm`, {}, quoteDetail.data.version);
  expect(confirmed.status).toBe(200);

  const created = await call(req, origin, "POST", `/api/v1/stores/${storeId}/orders`, {
    supplierId: supplier.data.id,
    quoteId: quote.data.id,
    lines: [{ productId: product.data.id, qtyOrdered: 6 }],
    expectedDeliveryDate: plusDays(3),
  });
  expect(created.status).toBe(201);
  const orderId = created.data.id as string;
  const submitted = await call(req, origin, "POST", `/api/v1/stores/${storeId}/orders/${orderId}/submit`, {}, created.data.version);
  expect(submitted.status).toBe(200);

  // the owner reads the order and approves exactly that content, in the app
  await page.goto(`/app/orders/${orderId}`);
  await expect(page.getByText("Chờ chủ cửa hàng duyệt").first()).toBeVisible();
  await page.getByRole("button", { name: "Duyệt đơn này" }).click();
  await expect(page.getByText("Đã duyệt · chờ nhà cung cấp").first()).toBeVisible();

  // the owner creates a one-time link and copies it; the supplier never signs in
  await page.getByRole("button", { name: "Tạo liên kết xác nhận" }).click();
  const link = await page.locator("#link-url").inputValue();
  expect(link).toMatch(/\/supplier#[A-Za-z0-9_-]{30,}$/);
  // the token is a credential: no request may carry it in its URL, where servers and proxies would log it
  const token = new URL(link).hash.slice(1);
  const leaked: string[] = [];
  page.on("request", (r) => {
    if (r.url().split("#")[0]!.includes(token) || (r.headers().referer ?? "").includes(token)) leaked.push(r.method());
  });

  await page.goto(link);
  await expect(page.getByRole("heading", { name: /Đơn / })).toBeVisible();
  await expect(page.getByText("NCC thử nghiệm (SYNTHETIC)").first()).toBeVisible();
  await page.getByRole("button", { name: "Xác nhận đơn" }).click();
  await expect(page.getByText("Cảm ơn. Bạn đã xác nhận đơn này.")).toBeVisible();

  // the same link now shows the first answer and cannot change it
  await page.reload();
  await expect(page.getByText(/Bạn đã xác nhận đơn này lúc/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Xác nhận đơn" })).toHaveCount(0);
  expect(leaked).toEqual([]);

  // back in the app: the order is confirmed by the supplier (through the link, not by phone)
  await page.goto(`/app/orders/${orderId}`);
  await expect(page.getByText("Nhà cung cấp đã xác nhận").first()).toBeVisible();
  await expect(page.getByText("Nhà cung cấp tự trả lời qua liên kết").first()).toBeVisible();

  // goods arrive in full: the receipt is recorded and only then the stock goes up
  await page.getByRole("link", { name: "Ghi nhận hàng nhập" }).click();
  await page.getByLabel("Số phiếu giao hàng").fill("PGH-E2E-001");
  await page.getByRole("button", { name: "Ghi nhận hàng nhập" }).click();
  await expect(page).toHaveURL(new RegExp(`/app/orders/${orderId}$`));
  await expect(page.getByText("Đã nhận đủ").first()).toBeVisible();

  // the incoming list no longer counts this order
  await page.goto("/app/incoming");
  await expect(page.getByText("Không có hàng đang về đã xác nhận")).toBeVisible();
});
