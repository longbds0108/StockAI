import { expect, test } from "@playwright/test";
import { addBrowserWallet, agreeOrder, draftOrder, fits, mint, newArcStore, openLink, openTreasury, orderState, proveSupplierWallet, setLimits, shot, sign, simulateCircle, usdcOf, waitForState } from "./flow";
import { RESOLVER, SUPPLIER } from "./keys";

/** What goes wrong, on a phone: a supplier who refuses, a short delivery, a decision, and a frozen vault. LOCAL CHAIN, SYNTHETIC. */
test("negative flows (LOCAL CHAIN, SYNTHETIC): refusal refunds, a short delivery is decided by the resolver, a freeze stops payments", async ({ page, browser }) => {
  await simulateCircle(page);
  const [supplierContext, resolverContext] = [await browser.newContext(), await browser.newContext()];
  const supplierWallet = await addBrowserWallet(supplierContext, SUPPLIER.key);
  await addBrowserWallet(resolverContext, RESOLVER.key);
  const [supplier, resolver] = [await supplierContext.newPage(), await resolverContext.newPage()];
  const { api } = await newArcStore(page, "Tranh chấp E2E (SYNTHETIC)");
  const supplierId = (await api("POST", "suppliers", { name: "NCC Tranh Chấp (SYNTHETIC)", phone: "0900000003", preferredChannel: "PHONE" })).id as string;

  const wallet = await openTreasury(page);
  await fits(page);
  await mint(wallet, 4_000_000n);
  await page.reload();
  await sign(page, "Nạp tiền", { form: () => page.locator("#vault-deposit").fill("4"), twice: true });
  await expect(page.getByText("Khi hạn mức còn bằng 0")).toBeVisible();
  await setLimits(page, "2", "4", "8", "4");
  await proveSupplierWallet(page, supplier, supplierId, supplierWallet);
  const before = await usdcOf(supplierWallet);
  const free = async () => (await api("GET", "budget")).availableMinor as string;

  await test.step("the supplier refuses on the chain: all the money is back in the vault", async () => {
    const { orderId } = await draftOrder(api, supplierId, "RJ-1", 10, "50000");
    const link = await agreeOrder(page, supplier, orderId);
    await sign(page, "Uỷ quyền trả tiền", { form: async () => {}, review: "0,50 USDC" });
    await waitForState(page, "Tiền đã khoá");
    expect(await free()).toBe("3500000");
    await openLink(supplier, link);
    await supplier.getByRole("button", { name: "Từ chối trên chuỗi" }).click();
    await expect(orderState(supplier)).toHaveText("Đã trả lại vào két", { timeout: 30_000 });
    await waitForState(page, "Đã trả lại vào két");
    await expect.poll(free, { timeout: 30_000 }).toBe("4000000");
    expect(await usdcOf(supplierWallet)).toBe(before);
  });

  await test.step("a short delivery: dispute on the chain, then the resolver splits the money", async () => {
    const { orderId, productId } = await draftOrder(api, supplierId, "SH-1", 10, "100000");
    const link = await agreeOrder(page, supplier, orderId);
    await sign(page, "Uỷ quyền trả tiền", { form: async () => {}, review: "1,00 USDC" });
    await waitForState(page, "Tiền đã khoá");
    await openLink(supplier, link);
    await supplier.getByRole("button", { name: "Xác nhận trên chuỗi" }).click();
    await supplier.getByLabel("Mã vận đơn hoặc số phiếu giao").fill("VD-SYN-2", { timeout: 30_000 });
    await supplier.getByRole("button", { name: "Báo đã giao đi trên chuỗi" }).click();
    await expect(orderState(supplier)).toHaveText("Đang giao", { timeout: 30_000 });
    const order = await api("GET", `orders/${orderId}`);
    await api("POST", `orders/${orderId}/receipts`, { deliveryRef: "PGH-SH-1", lines: [{ orderLineId: order.lines[0].id, qtyGood: 6 }] });
    await waitForState(page, "Đang giao");
    await page.getByLabel("Lý do", { exact: true }).selectOption("SHORT_DELIVERY");
    await page.locator("#d-desc").fill("Chỉ nhận được 6 trên 10 (SYNTHETIC)");
    await page.getByRole("button", { name: "Mở tranh chấp", exact: true }).click();
    await expect(page.getByTestId("escrow-next")).toContainText("tranh chấp chưa có trên chuỗi");
    // the resolver cannot decide what is not on the chain, so there is no link for them yet
    await page.goto("/app/disputes");
    await expect(page.getByRole("button", { name: "Lấy liên kết cho người phân xử" })).toHaveCount(0);
    await page.getByRole("link", { name: "Mở đơn hàng" }).click();
    await expect(page.getByRole("button", { name: "Nhận hàng và trả tiền" })).toBeDisabled();
    await sign(page, "Đưa tranh chấp lên chuỗi");
    await expect(orderState(page)).toHaveText("Đang tranh chấp");
    await shot(page, "11-order-disputed-mobile");

    await page.goto("/app/disputes");
    await page.getByRole("button", { name: "Lấy liên kết cho người phân xử" }).click();
    await resolver.goto(await page.getByLabel("Liên kết cho người phân xử").inputValue());
    await expect(orderState(resolver)).toHaveText("Đang tranh chấp");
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
    await sign(page, "Đóng băng");
    await page.goto(`/app/orders/${orderId}`);
    await page.getByRole("button", { name: "Uỷ quyền trả tiền" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Tiếp tục" }).click();
    await expect(page.getByRole("dialog").getByRole("alert")).toHaveText("Két đang đóng băng. Hãy mở lại trước.");
    await page.goto("/app/treasury");
    await sign(page, "Rút tiền", { form: () => page.locator("#vault-withdraw").fill("3,4"), review: "3,40 USDC" });
    expect(await usdcOf(wallet)).toBe(3_400_000n);
    await page.getByRole("button", { name: "Đối chiếu với chuỗi" }).click();
    await expect(page.getByText(/Không có khác biệt tại khối/)).toBeVisible();
    await shot(page, "14-treasury-frozen-mobile");
  });
  await supplierContext.close();
  await resolverContext.close();
});
