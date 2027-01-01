import { expect, test } from "@playwright/test";
import { addBrowserWallet, agreeOrder, draftOrder, fits, holdVaultFigures, newArcStore, openLink, openTreasury, orderState, proveSupplierWallet, refusal, setLimits, shot, sign, simulateCircle, usdcOf, waitForState } from "./flow";
import { RESOLVER, SUPPLIER } from "./keys";

/** What goes wrong, on a phone: a supplier who refuses, a short delivery, a decision, and a frozen vault. LOCAL CHAIN, SYNTHETIC. */
test("negative flows (LOCAL CHAIN, SYNTHETIC): refusal refunds, a short delivery is decided by the resolver, a freeze stops payments", async ({ page, browser }) => {
  await simulateCircle(page);
  const [supplierContext, resolverContext] = [await browser.newContext(), await browser.newContext()];
  const supplierWallet = await addBrowserWallet(supplierContext, SUPPLIER.key);
  await addBrowserWallet(resolverContext, RESOLVER.key);
  const [supplier, resolver] = [await supplierContext.newPage(), await resolverContext.newPage()];
  const { api, storeId } = await newArcStore(page, "Tranh chấp E2E (SYNTHETIC)");
  const supplierId = (await api("POST", "suppliers", { name: "NCC Tranh Chấp (SYNTHETIC)", phone: "0900000003", preferredChannel: "PHONE" })).id as string;

  const wallet = await openTreasury(page, 4_000_000n);
  await fits(page);
  await sign(page, "Nạp tiền", { form: () => page.locator("#vault-deposit").fill("4"), twice: true });
  await expect(page.getByText("Khi hạn mức còn bằng 0", { exact: false }).first()).toBeVisible();
  // any amount, not a fixed ceiling
  await setLimits(page, "5000", "20000", "80000", "50000");
  await expect(page.getByRole("region", { name: "Hạn mức chi" })).toContainText("5.000,00 USDC");
  await shot(page, "12-free-limits");
  await test.step("the resolver's wallet cannot be a supplier's: said before signing, and another one can be chosen", async () => {
    await resolver.goto(((await api("POST", `suppliers/${supplierId}/wallet-request`)) as { url: string }).url);
    await resolver.getByRole("button", { name: "Kết nối ví" }).click();
    await expect(resolver.locator("main").getByRole("alert")).toContainText("Ví này đã giữ vai trò khác trong StockAI");
    await expect(resolver.getByRole("button", { name: "Ký tin nhắn" })).toHaveCount(0);
    await expect(resolver.getByRole("button", { name: "Chọn ví khác" })).toBeEnabled();
    await shot(resolver, "11-wallet-role");
  });
  await proveSupplierWallet(page, supplier, supplierId, supplierWallet);
  const before = await usdcOf(supplierWallet);
  const free = async () => (await api("GET", "budget")).availableMinor as string;

  await test.step("the supplier refuses on the chain: all the money is back in the vault", async () => {
    const { orderId } = await draftOrder(api, supplierId, "RJ-1", 10, "50000");
    const link = await agreeOrder(page, supplier, orderId);
    await sign(page, "Giữ tiền cho đơn này", { form: async () => {}, review: "0,50 USDC" });
    await waitForState(page, "Tiền đã được giữ");
    expect(await free()).toBe("3500000");
    await openLink(supplier, link);
    await supplier.getByRole("button", { name: "Từ chối và trả lại tiền" }).click();
    await expect(orderState(supplier)).toHaveText("Đã trả lại vào két", { timeout: 30_000 });
    await waitForState(page, "Đã trả lại vào két");
    await expect.poll(free, { timeout: 30_000 }).toBe("4000000");
    expect(await usdcOf(supplierWallet)).toBe(before);
  });

  await test.step("a short delivery: dispute on the chain, then the resolver splits the money", async () => {
    const { orderId, productId } = await draftOrder(api, supplierId, "SH-1", 10, "100000");
    const link = await agreeOrder(page, supplier, orderId);
    await sign(page, "Giữ tiền cho đơn này", { form: async () => {}, review: "1,00 USDC" });
    await waitForState(page, "Tiền đã được giữ");
    await openLink(supplier, link);
    await supplier.getByRole("button", { name: "Nhận đơn và cam kết giao" }).click();
    await supplier.getByLabel("Mã vận đơn hoặc số phiếu giao").fill("VD-SYN-2", { timeout: 30_000 });
    await supplier.getByRole("button", { name: "Báo đã gửi hàng" }).click();
    await expect(orderState(supplier)).toHaveText("Nhà cung cấp đã gửi hàng", { timeout: 30_000 });
    const order = await api("GET", `orders/${orderId}`);
    await api("POST", `orders/${orderId}/receipts`, { deliveryRef: "PGH-SH-1", lines: [{ orderLineId: order.lines[0].id, qtyGood: 6 }] });
    await waitForState(page, "Nhà cung cấp đã gửi hàng");
    await page.getByRole("button", { name: "Báo cáo vấn đề" }).first().click();
    await expect(page.getByRole("dialog")).toContainText("1,00 USDC đang được giữ cho đơn này");
    await page.locator("#d-reason").selectOption("SHORT_DELIVERY");
    await page.locator("#d-desc").fill("Chỉ nhận được 6 trên 10 (SYNTHETIC)");
    await page.getByRole("button", { name: "Gửi báo cáo", exact: true }).click();
    await expect(page.getByTestId("escrow-next")).toContainText("Bạn đã báo sự cố");
    // the resolver cannot decide what is not on the chain, so there is no link for them yet
    await page.goto("/app/disputes");
    await expect(page.getByRole("button", { name: "Lấy liên kết cho người phân xử" })).toHaveCount(0);
    await page.getByRole("link", { name: "Mở đơn hàng" }).click();
    // nobody can pay in full by mistake while the problem is open: not on the page, and not past it
    await expect(page.getByRole("button", { name: "Trả tiền cho nhà cung cấp" })).toHaveCount(0);
    const past = await page.request.post(`/api/v1/stores/${storeId}/treasury/prepare`, { headers: { origin: new URL(page.url()).origin, "idempotency-key": crypto.randomUUID() }, data: { kind: "ACCEPT_RECEIPT", orderId } });
    expect((await past.json()).error.code).toBe("DISPUTE_OPEN");
    await sign(page, "Yêu cầu phân xử");
    await expect(orderState(page)).toHaveText("Đang chờ phân xử");
    await shot(page, "11-order-disputed-mobile");

    await page.goto("/app/disputes");
    await page.getByRole("button", { name: "Lấy liên kết cho người phân xử" }).click();
    await resolver.goto(await page.getByLabel("Liên kết cho người phân xử").inputValue());
    await expect(orderState(resolver)).toHaveText("Đang chờ phân xử");
    await resolver.locator("#rs-amount").fill("0,6");
    await resolver.getByLabel("Lý do quyết định").fill("Đã giao 6 trên 10 lon, trả đúng phần đã giao (SYNTHETIC).");
    await expect(resolver.getByText("Trả lại bên mua: 0,40 USDC")).toBeVisible();
    await fits(resolver);
    await shot(resolver, "12-resolver-mobile");
    await resolver.getByRole("button", { name: "Ký quyết định" }).click();
    await expect(orderState(resolver)).toHaveText("Đã chia cho hai bên", { timeout: 30_000 });

    await page.goto(`/app/orders/${orderId}`);
    await waitForState(page, "Đã chia cho hai bên");
    expect(await usdcOf(supplierWallet)).toBe(before + 600_000n);
    await expect.poll(free, { timeout: 30_000 }).toBe("3400000");
    expect((await api("GET", `inventory/${productId}`)).item.onHand).toBe(6);
    await fits(page);
    await shot(page, "13-order-split-mobile");
  });

  await test.step("a frozen vault pays nobody; the owner can still take the money out", async () => {
    const { orderId } = await draftOrder(api, supplierId, "FZ-1", 5, "100000");
    await agreeOrder(page, supplier, orderId);
    await page.goto("/app/treasury");
    await page.getByText("Chi tiết kỹ thuật và dừng khẩn cấp").click();
    await sign(page, "Đóng băng");
    await page.goto(`/app/orders/${orderId}`);
    await expect(page.getByTestId("pay-readiness")).toContainText("Đang đóng băng");
    await expect(page.getByRole("button", { name: "Giữ tiền cho đơn này" })).toHaveCount(0);
    expect(await refusal(page, storeId, { kind: "AUTHORIZE_ORDER", orderId })).toBe("Frozen");
    await page.goto("/app/treasury");
    await sign(page, "Rút tiền", { form: () => page.locator("#vault-withdraw").fill("3,4"), review: "3,40 USDC" });
    expect(await usdcOf(wallet)).toBe(3_400_000n);
    await page.getByRole("button", { name: "Kiểm tra thanh toán" }).click();
    await expect(page.getByText(/Khớp hoàn toàn với/)).toBeVisible();
    await shot(page, "14-treasury-frozen-mobile");
  });
  await test.step("done on the chain, and the figures are late: the page says so and brings itself up to date", async () => {
    // still the page of the step before: its wallet is open, so no other code is asked for
    const late = page.getByText("Giao dịch đã xong. Số liệu trên trang đang được cập nhật");
    const vault = page.getByRole("region", { name: "Két USDC được bảo vệ" });
    await expect(vault).toContainText("Đang đóng băng");
    await expect(late).toHaveCount(0);
    await page.getByText("Chi tiết kỹ thuật và dừng khẩn cấp").click();
    const release = await holdVaultFigures(storeId);
    try {
      await sign(page, "Mở đóng băng");
      await expect(late).toBeVisible();
      await expect(vault).toContainText("Đang đóng băng");
      // it is not tied to the page where the action was
      await page.goto("/app/dashboard");
      await expect(late).toBeVisible();
      await page.goto("/app/treasury");
      await expect(late).toBeVisible();
    } finally {
      await release();
    }
    // nobody reloads the page; it asks again at least every 30 seconds
    await expect(late).toHaveCount(0, { timeout: 60_000 });
    await expect(vault).toContainText("Đang hoạt động");
  });
  await supplierContext.close();
  await resolverContext.close();
});
