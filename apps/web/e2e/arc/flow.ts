import { randomUUID } from "node:crypto";
import { expect, type APIRequestContext, type BrowserContext, type Page } from "@playwright/test";
import { createPublicClient, createWalletClient, erc20Abi, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { arcTestnet, CHAIN_ID, USDC } from "@stockai/chain/constants";
import { CIRCLE_URL, RPC_URL } from "./keys";

/** Steps shared by the browser tests of the payment flow. Names, prices and money are SYNTHETIC. */
export const plusDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const chain = createPublicClient({ chain: arcTestnet, transport: http(RPC_URL) });
export const usdcOf = (address: Hex) => chain.readContract({ address: USDC, abi: erc20Abi, functionName: "balanceOf", args: [address] });
export const mint = async (to: string, amount: bigint) => {
  const r = await fetch(`${CIRCLE_URL}/test/mint`, { method: "POST", body: JSON.stringify({ to, amount: amount.toString() }) });
  expect(await r.json()).toEqual({ ok: true });
};
export const shot = (page: Page, name: string) => (process.env.E2E_SHOTS ? page.screenshot({ path: `${process.env.E2E_SHOTS}/${name}.png`, fullPage: true }) : undefined);
export const fits = async (page: Page) => {
  const width = page.viewportSize()!.width;
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
};

/** Circle's address answers from the simulation; the page keeps using the real SDK and the real address. */
export async function simulateCircle(page: Page) {
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "POST, OPTIONS" };
  await page.context().route("https://modular-sdk.circle.com/**", async (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const r = await fetch(CIRCLE_URL, { method: "POST", body: route.request().postData() });
    return route.fulfill({ status: r.status, headers: { ...cors, "content-type": "application/json" }, body: await r.text() });
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
}

/** An ordinary browser wallet that starts on another network, as most people's do. */
export async function addBrowserWallet(context: BrowserContext, key: Hex) {
  const account = privateKeyToAccount(key);
  const wallet = createWalletClient({ account, chain: arcTestnet, transport: http(RPC_URL) });
  let network = 1;
  await context.exposeBinding("__testWallet", async (_source, method: string, params: never[]) => {
    const [a] = params as unknown[];
    switch (method) {
      case "eth_requestAccounts": return [account.address];
      case "eth_chainId": return `0x${network.toString(16)}`;
      case "wallet_switchEthereumChain": network = Number((a as { chainId: string }).chainId); return null;
      case "personal_sign": return account.signMessage({ message: { raw: a as Hex } });
      case "eth_sendTransaction": {
        if (network !== CHAIN_ID) throw new Error("wrong network");
        const tx = a as { to: Hex; data: Hex };
        return wallet.sendTransaction({ to: tx.to, data: tx.data });
      }
      case "eth_getTransactionReceipt": return chain.request({ method, params } as never);
      default: throw new Error(`unexpected request: ${method}`);
    }
  });
  await context.addInitScript(() => {
    const provider = { request: ({ method, params }: { method: string; params?: unknown }) => (window as unknown as { __testWallet: (m: string, p: unknown) => Promise<unknown> }).__testWallet(method, params ?? []) };
    window.addEventListener("eip6963:requestProvider", () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: { info: { uuid: "e2e-wallet", name: "Test wallet" }, provider } })));
  });
  return account.address;
}

export async function newArcStore(page: Page, name: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(`arc-${randomUUID().slice(0, 8)}@e2e.local`);
  await page.getByRole("button", { name: "Gửi liên kết đăng nhập" }).click();
  await page.getByRole("link", { name: "Mở liên kết đăng nhập" }).click();
  await page.getByLabel("Tên cửa hàng").fill(name);
  await page.getByLabel("Quốc gia").selectOption("VN");
  await page.getByRole("button", { name: "Tạo cửa hàng" }).click();
  await expect(page).toHaveURL(/\/app\/dashboard/);
  const store = (await (await page.request.get("/api/v1/stores")).json()).data[0] as { id: string; mode: string; currency: string };
  expect(store).toMatchObject({ mode: "ARC_TESTNET", currency: "USDC" });
  const origin = new URL(page.url()).origin;
  return { storeId: store.id, api: api(page.request, origin, `/api/v1/stores/${store.id}`) };
}
export const api = (req: APIRequestContext, origin: string, base: string) => async (method: "GET" | "POST", path: string, data?: unknown, ifMatch?: number) => {
  const headers: Record<string, string> = { origin, ...(method === "POST" ? { "idempotency-key": randomUUID() } : {}), ...(ifMatch ? { "if-match": String(ifMatch) } : {}) };
  const r = method === "GET" ? await req.get(`${base}/${path}`, { headers }) : await req.post(`${base}/${path}`, { headers, data });
  const body = await r.json().catch(() => null);
  expect(r.ok(), `${method} ${path}: ${JSON.stringify(body?.error)}`).toBe(true);
  return body.data;
};
export type Api = ReturnType<typeof api>;

/** Opens an owner action, fills its form, reads the review, signs with the passkey, and waits for the chain. */
export async function sign(page: Page, button: string, opts: { form?: () => Promise<void>; review?: string | RegExp } = {}) {
  await page.getByRole("button", { name: button, exact: true }).click();
  const dialog = page.getByRole("dialog");
  if (opts.form) {
    await opts.form();
    await dialog.getByRole("button", { name: "Tiếp tục" }).click();
  }
  if (opts.review) await expect(dialog.getByRole("region", { name: /Kiểm tra/ })).toContainText(opts.review, { ignoreCase: true });
  await dialog.getByRole("button", { name: "Ký bằng passkey", exact: true }).click();
  await expect(page.getByText("Đã xác nhận trên chuỗi.").first()).toBeVisible({ timeout: 45_000 });
  // the page has already moved on when the button that was pressed no longer applies; otherwise the result stays open
  await dialog.getByRole("button", { name: "Đóng", exact: true }).last().click({ timeout: 3_000 }).catch(() => undefined);
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Đã xác nhận trên chuỗi.")).toHaveCount(0, { timeout: 15_000 });
}

/** Wallet, recovery words used once, vault. Returns the wallet's address. */
export async function openTreasury(page: Page): Promise<Hex> {
  await page.goto("/app/treasury");
  await page.getByRole("button", { name: "Tạo ví bằng passkey" }).click();
  const card = page.getByRole("region", { name: "Ví chủ cửa hàng" });
  await expect(card.getByText("Đã tạo", { exact: true })).toBeVisible({ timeout: 45_000 });
  const address = (await card.locator("code").first().innerText()) as Hex;

  await page.getByRole("button", { name: "Tạo từ khôi phục" }).click();
  await expect(page.getByTestId("recovery-words").locator("li")).toHaveCount(12);
  const words = (await page.getByTestId("recovery-words").locator("li").allInnerTexts()).map((w) => w.replace(/^\d+\s*/, "").trim());
  await page.getByRole("button", { name: "Tôi đã ghi xong" }).click();
  await page.getByLabel("Gõ lại cả 12 từ từ tờ giấy").fill(words.join(" "));
  await page.getByRole("button", { name: "Đăng ký khoá khôi phục" }).click();
  await expect(page.getByText("Đã cài, chưa thử")).toBeVisible({ timeout: 45_000 });
  await page.getByRole("button", { name: "Thử khôi phục ngay" }).click();
  await page.getByLabel("12 từ khôi phục").fill(words.join(" "));
  await page.getByRole("button", { name: "Tạo passkey mới và khôi phục" }).click();
  await expect(page.getByText("Khôi phục hoạt động. Passkey mới mở được ví.")).toBeVisible({ timeout: 45_000 });
  await page.getByRole("dialog").getByRole("button", { name: "Đóng", exact: true }).last().click();

  await sign(page, "Tạo két");
  await expect(page.getByText("Địa chỉ két")).toBeVisible();
  return address;
}

/** The supplier proves the wallet on their own device; the owner then lets the vault pay it. */
export async function proveSupplierWallet(page: Page, supplier: Page, supplierId: string, address: string) {
  await page.goto(`/app/suppliers/${supplierId}`);
  await page.getByRole("button", { name: "Yêu cầu ví" }).click();
  await supplier.goto(await page.locator("#wallet-link").inputValue());
  await supplier.getByRole("button", { name: "Kết nối ví" }).click();
  await expect(supplier.getByText(address, { exact: true })).toBeVisible();
  await supplier.getByRole("button", { name: "Ký tin nhắn" }).click();
  await expect(supplier.getByText(/sẽ gọi điện kiểm tra địa chỉ/)).toBeVisible();
  await page.reload();
  await sign(page, "Cho phép", { form: () => page.getByRole("dialog").getByRole("checkbox").check(), review: address });
  await expect(page.getByText("Két cho phép").first()).toBeVisible();
}

export const orderState = (page: Page) => page.getByTestId("escrow-state").first();
/** the payment worker works on its own; the page is read again until it shows the result */
export async function waitForState(page: Page, label: string) {
  await expect(async () => {
    await page.reload();
    await expect(orderState(page)).toHaveText(label, { timeout: 2_500 });
  }).toPass({ timeout: 60_000 });
}
/** from a draft to "supplier confirmed", with the owner and the supplier on their own pages; returns the supplier's link */
export async function agreeOrder(page: Page, supplier: Page, orderId: string) {
  await page.goto(`/app/orders/${orderId}`);
  await page.getByRole("button", { name: "Gửi chủ cửa hàng duyệt" }).click();
  await page.getByRole("button", { name: "Duyệt đơn này" }).click();
  await page.getByRole("button", { name: "Tạo liên kết xác nhận" }).click();
  const link = await page.locator("#link-url").inputValue();
  await supplier.goto(link);
  await supplier.getByRole("button", { name: "Xác nhận đơn", exact: true }).click();
  await expect(supplier.getByText("Cảm ơn. Bạn đã xác nhận đơn này.")).toBeVisible();
  await page.goto(`/app/orders/${orderId}`);
  return link;
}

/** a confirmed quote and a draft order for one product, made through the API; the rest happens on the pages */
export async function draftOrder(api: Api, supplierId: string, sku: string, qty: number, unitPriceMinor: string) {
  const product = await api("POST", "products", { sku, name: `Hàng thử ${sku} (SYNTHETIC)`, baseUnit: "lon", packSize: 1, leadDays: 2 });
  const q = await api("POST", "quotes", { supplierId, expiresAt: `${plusDays(20)}T23:59:59+07:00`, shippingFeeMinor: "0", lines: [{ productId: product.id, unitPriceMinor, moqUnits: 1, leadDays: 2 }] });
  await api("POST", `quotes/${q.id}/confirm`, {}, (await api("GET", `quotes/${q.id}`)).version);
  const o = await api("POST", "orders", { supplierId, quoteId: q.id, lines: [{ productId: product.id, qtyOrdered: qty }], expectedDeliveryDate: plusDays(3) });
  return { orderId: o.id as string, productId: product.id as string };
}

export const setLimits = (page: Page, order: string, day: string, period: string, locked: string) =>
  sign(page, "Đổi hạn mức", {
    form: async () => {
      for (const [k, v] of Object.entries({ maxOrderMinor: order, maxDailyMinor: day, maxPeriodMinor: period, maxLockedMinor: locked })) await page.locator(`#limit-${k}`).fill(v);
    },
  });

/** Opens a link afresh. Only the part after "#" tells such links apart, and that alone does not load a page again. */
export const openLink = async (page: Page, url: string) => {
  await page.goto("about:blank");
  await page.goto(url);
};
