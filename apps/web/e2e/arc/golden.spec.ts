import { expect, test } from "@playwright/test";
import type { Hex } from "viem";
import { makeTextPdf, SYNTHETIC_INVOICE_LINES } from "@stockai/documents/fixtures";
import { addBrowserWallet, agreeOrder, fits, newArcStore, openLink, openTreasury, orderState, plusDays, proveSupplierWallet, refusal, setLimits, shot, sign, simulateCircle, usdcOf, waitForState } from "./flow";
import { uploadInvoice } from "../upload";
import { SUPPLIER } from "./keys";

/**
 * The golden flow of the specification, from the first sign-in to the paid supplier. SYNTHETIC data, a chain on this
 * computer and a simulation of Circle's servers: this proves the software, not a payment on Arc Testnet.
 */
test("golden flow (LOCAL CHAIN, SYNTHETIC): invoice, forecast, order, vault, escrow, delivery, payment", async ({ page, browser }) => {
  await simulateCircle(page);
  const other = await browser.newContext();
  const supplierWallet = await addBrowserWallet(other, SUPPLIER.key);
  const supplier = await other.newPage();
  const { api, storeId } = await newArcStore(page, "Golden E2E (SYNTHETIC)"); // 1, 2

  const ids: Record<string, string> = {};
  await test.step("3–6: products, invoice, reviewed figures, stock", async () => {
    for (const [sku, name, baseUnit, packSize] of [["COCA-330", "Coca-Cola lon 330ml", "lon", 24], ["HH-01", "Mì Hảo Hảo tôm chua cay", "gói", 30], ["AQ-500", "Nước suối Aquafina 500ml", "chai", 24]] as const) {
      ids[sku] = (await api("POST", "products", { sku, name, baseUnit, packSize, leadDays: 2 })).id;
    }
    await page.goto("/app/documents");
    await uploadInvoice(page, { name: "hoa-don-synthetic.pdf", mimeType: "application/pdf", buffer: Buffer.from(makeTextPdf(SYNTHETIC_INVOICE_LINES)) });
    await expect(page.getByRole("heading", { name: "Thông tin hóa đơn" })).toBeVisible({ timeout: 60_000 });
    await page.getByRole("button", { name: "Xác nhận nhập kho" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Nhập kho" }).click();
    await expect(page.getByText("Đã nhập kho", { exact: true })).toBeVisible();
  });
  const cola = ids["COCA-330"]!;
  const onHand = async () => (await api("GET", `inventory/${cola}`)).item.onHand as number;
  expect(await onHand()).toBe(48);

  await test.step("7–9: sales, forecast, reorder proposal", async () => {
    for (let d = -21; d <= -1; d++) await api("POST", "sales/daily", { date: plusDays(d), deductStock: false, lines: [{ productId: cola, qty: 8 + ((d * 7 + 50) % 7) }] });
    await api("POST", "sales/daily", { date: plusDays(0), deductStock: true, lines: [{ productId: cola, qty: 40 }] });
    expect(await onHand()).toBe(8);
    await expect(async () => {
      const run = await api("POST", "forecast/runs", {});
      await expect.poll(async () => (await api("GET", `forecast/runs/${run.runId}`)).status, { timeout: 30_000, intervals: [400] }).toBe("DONE");
      expect(run.reused).toBeFalsy();
    }).toPass({ timeout: 90_000 });
    await page.goto("/app/forecast/recommendations");
    await expect(page.getByRole("link", { name: "Coca-Cola lon 330ml" }).filter({ visible: true }).first()).toBeVisible();
  });

  let supplierId = "";
  await test.step("10: quotes from two suppliers, compared", async () => {
    const dear = await api("POST", "suppliers", { name: "NCC Giá Cao (SYNTHETIC)", phone: "0900000001", preferredChannel: "PHONE" });
    const q = await api("POST", "quotes", { supplierId: dear.id, expiresAt: `${plusDays(20)}T23:59:59+07:00`, shippingFeeMinor: "0", lines: [{ productId: cola, unitPriceMinor: "9000", moqUnits: 24, leadDays: 2 }] });
    await api("POST", `quotes/${q.id}/confirm`, {}, (await api("GET", `quotes/${q.id}`)).version);
    supplierId = (await api("POST", "suppliers", { name: "NCC Giá Tốt (SYNTHETIC)", phone: "0900000002", preferredChannel: "PHONE" })).id;
    await page.goto(`/app/suppliers/${supplierId}`);
    await page.getByText("Hoặc điền từ tin nhắn, ảnh hay PDF").click();
    await page.getByLabel("Dán tin nhắn của nhà cung cấp").fill("Coca-Cola lon 330ml 0,005 USDC, tối thiểu 24, giao 2 ngày");
    await page.getByRole("button", { name: "Đọc tin nhắn" }).click();
    await expect(page.getByLabel("Giá Coca-Cola lon 330ml")).toHaveValue("0,005");
    await page.getByRole("button", { name: "Lưu và dùng giá này" }).click();
    await expect(page.getByText("Đã xác nhận", { exact: true }).first()).toBeVisible();
    await page.goto("/app/quotes");
    await page.getByRole("checkbox", { name: /Coca-Cola/ }).check();
    await page.getByLabel("Số lượng cần mua").fill("100");
    await page.getByRole("button", { name: "So sánh báo giá" }).click();
    await expect(page.getByRole("row", { name: /NCC Giá Tốt/ }).filter({ hasText: "0,005 USDC" }).first()).toContainText("Gợi ý");
    await expect(page.getByRole("row", { name: /NCC Giá Cao/ }).filter({ hasText: "0,009 USDC" }).first()).toBeVisible();
  });

  await test.step("11: the owner's budget", async () => {
    await page.goto("/app/finance?tab=budget");
    await page.getByRole("button", { name: "Cập nhật ngân sách" }).click();
    await page.locator("#budget-available").fill("5");
    await page.locator("#budget-reserve").fill("1");
    await page.getByRole("dialog").getByRole("button", { name: "Lưu thay đổi" }).click();
    await expect(page.getByRole("region", { name: "Ngân sách nhập hàng" })).toContainText("4,00 USDC");
  });

  let orderId = "", qty = 0, total = 0n;
  await test.step("9, 12: the proposal becomes a draft only when a person creates it", async () => {
    await page.goto("/app/agent");
    await page.getByRole("button", { name: "Tôi đồng ý, bắt đầu" }).click();
    await page.getByLabel("Câu hỏi").fill("Hôm nay nên nhập gì?");
    await page.getByRole("button", { name: "Gửi", exact: true }).click();
    const proposal = page.getByTestId("order-proposals");
    await expect(proposal).toContainText("NCC Giá Tốt (SYNTHETIC)");
    await shot(page, "01-assistant-proposal");
    expect(await api("GET", "orders")).toHaveLength(0); // the assistant created nothing
    await proposal.getByRole("link", { name: "Xem lại và đặt hàng" }).click();
    const input = page.getByLabel("Số lượng Coca-Cola lon 330ml");
    await expect(input).toHaveValue(/^[1-9]\d*$/);
    await page.getByRole("button", { name: "Tạo đơn nháp" }).click();
    await expect(page).toHaveURL(/\/app\/orders\/[0-9a-f-]{36}$/);
    orderId = page.url().split("/").pop()!;
    const o = await api("GET", `orders/${orderId}`);
    [qty, total] = [o.lines[0].qtyOrdered, BigInt(o.totalMinor)];
    expect(total).toBe(BigInt(qty) * 5_000n);
    expect(total).toBeLessThan(1_500_000n);
  });
  let link = "";
  let ownerWallet: Hex = "0x";
  await test.step("13: approval, and the supplier agrees to exactly that order", async () => {
    link = await agreeOrder(page, supplier, orderId);
    // the supplier hears that the wallet is confirmed through a link of its own, and this page offers no wallet
    await expect(supplier.locator('[data-step="wallet"]')).toHaveAttribute("data-state", "now");
    await expect(supplier.getByText("Cửa hàng sẽ gửi bạn một liên kết riêng")).toBeVisible();
    await expect(supplier.getByRole("button", { name: "Kết nối ví" })).toHaveCount(0);
    // the owner can ask for it at once, before their own vault is ready
    await expect(page.getByTestId("pay-readiness").getByRole("button", { name: "Yêu cầu ví" })).toBeVisible();
  });

  await test.step("14–17: wallet by email code, vault, deposit, limits", async () => {
    const wallet = await openTreasury(page, 5_000_000n);
    ownerWallet = wallet;
    await sign(page, "Nạp tiền", { form: () => page.locator("#vault-deposit").fill("3"), review: "3,00 USDC", twice: true });
    await expect(page.getByText("3,00 USDC").first()).toBeVisible();
    expect(await usdcOf(wallet)).toBe(2_000_000n);
    await setLimits(page, "0,01", "2", "4", "2");
    await expect(page.getByRole("region", { name: "Hạn mức chi" })).toContainText("0,01 USDC");
    // the owner says no at Circle: nothing is sent, and the page does not pretend otherwise
    await page.getByRole("button", { name: "Rút tiền", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await page.locator("#vault-withdraw").fill("1");
    await dialog.getByRole("button", { name: "Tiếp tục" }).click();
    await dialog.getByRole("button", { name: "Xác nhận bằng ví của tôi", exact: true }).click();
    await page.frameLocator("#sdkIframe").getByRole("button", { name: "Close window" }).click();
    await expect(dialog.getByRole("alert")).toBeVisible();
    expect(await usdcOf(wallet)).toBe(2_000_000n);
    await dialog.getByRole("button", { name: "Hủy", exact: true }).click();
    await fits(page);
    await shot(page, "02-treasury");
  });

  await test.step("18: the supplier's wallet", async () => {
    await proveSupplierWallet(page, supplier, supplierId, supplierWallet);
    // the order link shows that step as done
    await supplier.goto("about:blank");
    await supplier.goto(link);
    await expect(supplier.locator('[data-step="held"]')).toHaveAttribute("data-state", "now");
    await expect(supplier.locator('[data-step="wallet"]')).toHaveAttribute("data-state", "done");
    await expect(supplier.getByText("Ví nhận USDC của bạn đã được xác nhận")).toBeVisible();
    // goods may arrive before the money is held, but the owner is told so
    await page.goto(`/app/orders/${orderId}/receive`);
    await expect(page.getByText("Tiền cho đơn này chưa được giữ")).toBeVisible();
  });

  await test.step("19: over the limit nothing is signed; the limit is changed right there, then the owner authorizes", async () => {
    await page.goto(`/app/orders/${orderId}`);
    const ready = page.getByTestId("pay-readiness");
    await expect(ready).toContainText("Hạn mức một đơn của bạn là 0,01 USDC");
    await expect(page.getByRole("button", { name: "Giữ tiền cho đơn này" })).toHaveCount(0);
    expect(await refusal(page, storeId, { kind: "AUTHORIZE_ORDER", orderId })).toBe("OrderCapExceeded");
    await shot(page, "03-order-over-limit");
    await sign(page, "Đổi hạn mức", { form: () => page.locator("#limit-maxOrderMinor").fill("1,5") });
    await sign(page, "Giữ tiền cho đơn này", { form: async () => {}, review: supplierWallet });
  });

  await test.step("20–21: the payment worker locks the money, once", async () => {
    await waitForState(page, "Tiền đã được giữ");
    await page.getByText("Chi tiết giao dịch").click();
    await expect(page.getByTestId("escrow-evidence").getByText("Giữ USDC cho đơn")).toHaveCount(1);
    await shot(page, "03-order-funded");
  });

  await test.step("22: the supplier confirms and ships on the chain", async () => {
    await openLink(supplier, link);
    await expect(orderState(supplier)).toHaveText("Tiền đã được giữ");
    await supplier.getByRole("button", { name: "Nhận đơn và cam kết giao" }).click();
    await expect(orderState(supplier)).toHaveText("Nhà cung cấp cam kết giao", { timeout: 30_000 });
    await supplier.getByLabel("Mã vận đơn hoặc số phiếu giao").fill("VD-SYN-1");
    await supplier.getByRole("button", { name: "Báo đã gửi hàng" }).click();
    await expect(orderState(supplier)).toHaveText("Nhà cung cấp đã gửi hàng", { timeout: 30_000 });
    await shot(supplier, "04-supplier-shipped");
  });

  await test.step("23–24: goods counted in, stock moves once, nothing is paid by that alone", async () => {
    await waitForState(page, "Nhà cung cấp đã gửi hàng");
    // paying is not offered before the goods are counted, and the way to count them is
    await expect(page.getByRole("button", { name: "Trả tiền cho nhà cung cấp" })).toHaveCount(0);
    await expect(page.getByTestId("order-now").getByRole("link", { name: "Ghi nhận hàng nhập" })).toBeVisible();
    await page.goto(`/app/orders/${orderId}/receive`);
    await page.getByLabel("Số phiếu giao hàng").fill("PGH-GOLDEN-1");
    await page.getByRole("button", { name: "Ghi nhận hàng nhập" }).click();
    await expect(page.getByText("Đã nhận đủ").first()).toBeVisible();
    expect(await onHand()).toBe(8 + qty);
    expect(await usdcOf(supplierWallet)).toBe(0n);
  });

  await test.step("25–27: the owner releases the payment; chain and database agree", async () => {
    await sign(page, "Trả tiền cho nhà cung cấp", { review: supplierWallet });
    await expect(orderState(page)).toHaveText("Đã trả nhà cung cấp");
    expect(await usdcOf(supplierWallet)).toBe(total);
    expect(await onHand()).toBe(8 + qty);
    // a local chain has no public explorer: no link may pretend otherwise
    await expect(page.getByTestId("escrow-evidence").getByRole("link")).toHaveCount(0);
    await shot(page, "05-order-paid");
    await page.goto("/app/treasury");
    await page.getByRole("button", { name: "Kiểm tra thanh toán" }).click();
    await expect(page.getByText(/Khớp hoàn toàn với/)).toBeVisible();
    await page.goto("/app/transactions");
    await expect(page.getByRole("region", { name: /./ }).filter({ hasText: "Đã trả nhà cung cấp" }).first()).toBeVisible();
    await expect(page.getByText("Trả tiền nhà cung cấp").first()).toBeVisible();
    await fits(page);
    await shot(page, "06-transactions");
  });

  const shown = (v: bigint) => `${(Number(v) / 1e6).toFixed(6).replace(/0+$/, "").replace(/^(\d+\.\d?)$/, (s) => s.padEnd(4, "0")).replace(".", ",")} USDC`;
  await test.step("28: finance and dashboard use the vault's real balance", async () => {
    const text = shown(3_000_000n - total);
    for (const url of ["/app/finance?tab=budget", "/app/dashboard"]) {
      await page.goto(url);
      const budget = page.getByRole("region", { name: "Ngân sách nhập hàng" });
      await expect(budget).toContainText(text);
      await expect(budget).toContainText("Số dư khả dụng của két");
      await fits(page);
      await shot(page, `07-${url.split("/").pop()!.split("?")[0]}`);
    }
  });
  await test.step("29: the owner sees all their money, and the wallet's address with its code", async () => {
    await page.goto("/app/dashboard");
    const mine = page.getByRole("region", { name: "Tiền của bạn" });
    const wallet = await usdcOf(ownerWallet);
    await expect(mine.getByTestId("money-total")).toHaveText(shown(wallet + 3_000_000n - total));
    await expect(mine).toContainText(shown(wallet));
    await mine.getByRole("button", { name: "Nhận USDC" }).click();
    const receive = page.getByRole("dialog", { name: "Nhận USDC" });
    await expect(receive.locator("code")).toHaveText(ownerWallet);
    await expect(receive.getByRole("img", { name: "Mã QR địa chỉ ví của bạn" })).toBeVisible();
    await shot(page, "08-receive");
    await receive.getByRole("button", { name: "Đóng" }).click();
    await page.getByRole("button", { name: "Tài khoản" }).click();
    await page.getByRole("link", { name: /Ví của tôi/ }).click();
    await expect(page.getByRole("region", { name: "Ví chủ cửa hàng" }).getByRole("img", { name: "Mã QR địa chỉ ví của bạn" })).toBeVisible();
    await fits(page);
    await shot(page, "09-wallet");
    await page.setViewportSize({ width: 390, height: 844 });
    await fits(page);
    await shot(page, "09-wallet-phone");
    await page.goto("/app/dashboard");
    await expect(mine.getByTestId("money-total")).toBeVisible();
    await fits(page);
    await shot(page, "10-money-phone");
  });
  await other.close();
});
