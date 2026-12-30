import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { enterCode } from "./sign-in";

async function signInNewStore(page: Page, store: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(`inv-${randomUUID().slice(0, 8)}@e2e.local`);
  await enterCode(page);
  await page.getByLabel("Tên cửa hàng").fill(store);
  await page.getByLabel("Quốc gia").selectOption("VN");
  await page.getByRole("button", { name: "Tạo cửa hàng" }).click();
  await expect(page).toHaveURL(/\/app\/setup/);
}

const visible = (page: Page, name: string | RegExp) => page.getByRole("button", { name }).filter({ visible: true }).first();

/** Spec §12.1 golden inventory flow: opening count 30 → receipt 48 → recount 102, history kept. A line from before the
 * count can no longer be reversed, because the count already made up for it; a line recorded after the count can. */
test("count, receive, recount and correct stock", async ({ page }) => {
  await signInNewStore(page, "Kho E2E");
  await page.goto("/app/products?new=1&barcode=8934588012228");
  const dialog = page.getByRole("dialog", { name: "Thêm sản phẩm" });
  await dialog.getByLabel("Tên sản phẩm").fill("Nước suối 500ml");
  await dialog.getByLabel("Mã SKU").fill("NS-500");
  await dialog.getByLabel("Đơn vị bán").fill("chai");
  await expect(dialog.getByLabel(/Mã vạch/)).toHaveValue("8934588012228");
  await dialog.getByRole("button", { name: "Thêm sản phẩm" }).click();
  await expect(dialog).toBeHidden();

  await page.goto("/app/inventory");
  await expect(page.getByText("Chưa có số tồn", { exact: true }).filter({ visible: true }).first()).toBeVisible();

  // opening count
  await visible(page, "Đếm lần đầu").click();
  let drawer = page.getByRole("dialog", { name: "Nước suối 500ml" });
  // the keyboard starts in the field and goes back to the button that opened the drawer
  await expect(drawer.getByLabel(/Số đếm được/)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(visible(page, "Đếm lần đầu")).toBeFocused();
  await visible(page, "Đếm lần đầu").click();
  await drawer.getByLabel(/Số đếm được/).fill("30");
  await drawer.getByRole("button", { name: "Lưu kiểm kê" }).click();
  await expect(drawer).toBeHidden();
  await expect(page.getByText("30", { exact: true }).filter({ visible: true }).first()).toBeVisible();

  // receipt +48
  await visible(page, "Ghi nhận").click();
  drawer = page.getByRole("dialog", { name: "Nước suối 500ml" });
  await drawer.getByText("Nhập hàng", { exact: true }).click();
  await drawer.getByLabel(/Số lượng/).fill("48");
  await expect(drawer.getByText(/Tồn sau khi ghi/)).toContainText("78");
  await drawer.getByRole("button", { name: "Ghi nhập hàng" }).click();
  await expect(drawer).toBeHidden();
  await expect(page.getByText("78", { exact: true }).filter({ visible: true }).first()).toBeVisible();

  // a sale larger than stock is refused before anything is written
  await visible(page, "Ghi nhận").click();
  drawer = page.getByRole("dialog", { name: "Nước suối 500ml" });
  await drawer.getByText("Bán hàng", { exact: true }).click();
  await drawer.getByLabel(/Số lượng/).fill("500");
  await drawer.getByRole("button", { name: "Ghi bán hàng" }).click();
  await expect(drawer.getByRole("alert")).toContainText("Không đủ tồn kho");
  await drawer.getByRole("button", { name: "Đóng" }).click();

  // recount 102
  await visible(page, "Kiểm kê").click();
  drawer = page.getByRole("dialog", { name: "Nước suối 500ml" });
  await drawer.getByLabel(/Số đếm được/).fill("102");
  await expect(drawer.getByText(/Chênh lệch/)).toContainText("+24");
  await drawer.getByRole("button", { name: "Lưu kiểm kê" }).click();
  await expect(drawer).toBeHidden();

  // the product's own page shows the same figure
  const list = page.url();
  await page.goto("/app/products");
  await page.getByRole("link", { name: /Nước suối 500ml/ }).filter({ visible: true }).first().click();
  await expect(page.getByRole("region", { name: "Tồn kho", exact: true })).toContainText("102");
  await page.goto(list);

  // history keeps every line
  await page.getByRole("link", { name: "Nước suối 500ml" }).filter({ visible: true }).first().click();
  await expect(page).toHaveURL(/\/app\/inventory\/[0-9a-f-]{36}/);
  await expect(page.getByText("102", { exact: true }).filter({ visible: true }).first()).toBeVisible();
  for (const label of ["Tồn đầu", "Nhập hàng", "Kiểm kê"]) {
    await expect(page.getByText(label, { exact: true }).filter({ visible: true }).first()).toBeVisible();
  }
  const receiptRow = page.locator("tr, li").filter({ visible: true }).filter({ hasText: "Nhập hàng" }).filter({ hasText: "+48" }).first();
  await receiptRow.getByRole("button", { name: "Điều chỉnh" }).click();
  drawer = page.getByRole("dialog", { name: "Điều chỉnh biến động" });
  await expect(drawer.getByText(/Đã kiểm kê sau đó: 102 chai/)).toBeVisible();
  await expect(drawer.getByText(/bấm “Kiểm kê”/)).toBeVisible();
  await expect(drawer.getByRole("button", { name: "Ghi điều chỉnh" })).toHaveCount(0);
  await drawer.getByRole("button", { name: "Đóng" }).click();
  await expect(drawer).toBeHidden();
  await expect(page.getByText("102", { exact: true }).filter({ visible: true }).first()).toBeVisible();

  // a receipt recorded after the count is reversed as before: 102 → 107 → 102
  await page.goto("/app/inventory");
  await visible(page, "Ghi nhận").click();
  drawer = page.getByRole("dialog", { name: "Nước suối 500ml" });
  await drawer.getByText("Nhập hàng", { exact: true }).click();
  await drawer.getByLabel(/Số lượng/).fill("5");
  await drawer.getByRole("button", { name: "Ghi nhập hàng" }).click();
  await expect(drawer).toBeHidden();
  await expect(page.getByText("107", { exact: true }).filter({ visible: true }).first()).toBeVisible();
  await page.getByRole("link", { name: "Nước suối 500ml" }).filter({ visible: true }).first().click();
  await page.locator("tr, li").filter({ visible: true }).filter({ hasText: "Nhập hàng" }).filter({ hasText: "+5" }).first().getByRole("button", { name: "Điều chỉnh" }).click();
  drawer = page.getByRole("dialog", { name: "Điều chỉnh biến động" });
  await drawer.getByLabel("Lý do").fill("Nhập nhầm phiếu");
  await drawer.getByRole("button", { name: "Ghi điều chỉnh" }).click();
  await expect(drawer).toBeHidden();
  await expect(page.getByText("Đã điều chỉnh").filter({ visible: true }).first()).toBeVisible();
  await page.goto("/app/inventory");
  await expect(page.getByText("102", { exact: true }).filter({ visible: true }).first()).toBeVisible();

  // unknown barcode offers to create the product, nothing else
  await page.goto("/app/inventory?barcode=0000000000000");
  await expect(page.getByText("Chưa có sản phẩm với mã vạch 0000000000000")).toBeVisible();
  await expect(page.getByRole("link", { name: "Tạo sản phẩm với mã này" })).toHaveAttribute("href", /barcode=0000000000000/);
  // the known barcode finds the product
  await page.goto("/app/inventory?barcode=8934588012228");
  await expect(page.getByRole("link", { name: "Nước suối 500ml" }).filter({ visible: true }).first()).toBeVisible();
});

/** Spec §4 CSV: preview → fix errors → apply once; the same file is refused; sales history does not move stock. */
test("import products and sales from CSV", async ({ page }) => {
  await signInNewStore(page, "CSV E2E");
  await page.goto("/app/inventory");
  await page.getByRole("link", { name: "Nhập từ CSV" }).first().click();
  await expect(page).toHaveURL(/\/app\/inventory\/import/);

  const bad = "sku,name,base_unit,opening_qty\nCOCA-330,Coca-Cola lon 330ml,lon,30\nBAD SKU,Lỗi,lon,1\n";
  await page.locator("#import-file").setInputFiles({ name: "loi.csv", mimeType: "text/csv", buffer: Buffer.from(bad) });
  await expect(page.getByText("1 lỗi")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Nhập 1 dòng/ })).toBeDisabled();

  const good = "\uFEFFsku;Tên sản phẩm;Đơn vị;Tồn đầu;safety_stock\nCOCA-330;Coca-Cola lon 330ml;lon;30;10\nHH-01;Mì Hảo Hảo;gói;5;20\n";
  await page.locator("#import-file").setInputFiles({ name: "san-pham.csv", mimeType: "text/csv", buffer: Buffer.from(good) });
  await expect(page.getByText("2 sẽ thêm")).toBeVisible();
  await page.getByRole("button", { name: "Nhập 2 dòng" }).click();
  await expect(page.getByText("Đã nhập 2 dòng")).toBeVisible();
  await expect(page.getByText("2 thêm")).toBeVisible();

  // the same bytes again: flagged in preview, cannot be applied
  await page.locator("#import-file").setInputFiles({ name: "lan-2.csv", mimeType: "text/csv", buffer: Buffer.from(good) });
  await expect(page.getByText("File này đã được nhập trước đó.").first()).toBeVisible();

  await page.goto("/app/inventory");
  await expect(page.getByText("Sắp hết", { exact: true }).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Coca-Cola lon 330ml" }).filter({ visible: true }).first()).toBeVisible();

  // sales history
  await page.goto("/app/inventory/import?kind=SALES");
  const sales = "sku,date,qty,source,stockout_flag\nCOCA-330,2026-12-01,12,,0\nCOCA-330,2026-12-02,9,,1\n";
  await page.locator("#import-file").setInputFiles({ name: "so-ban.csv", mimeType: "text/csv", buffer: Buffer.from(sales) });
  await page.getByRole("button", { name: "Nhập 2 dòng" }).click();
  await expect(page.getByText("Đã nhập 2 dòng")).toBeVisible();
  await page.goto("/app/sales");
  await expect(page.getByRole("heading", { level: 1, name: "Bán hàng" })).toBeVisible();
  await expect(page.getByText("Hết hàng", { exact: true }).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText("2/30").or(page.getByText(/\d+\/30/)).first()).toBeVisible();

  // stock was not touched by the sales file
  await page.getByRole("link", { name: "Coca-Cola lon 330ml" }).first().click();
  await expect(page.getByText("30", { exact: true }).filter({ visible: true }).first()).toBeVisible();
});
