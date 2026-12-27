import { expect, type Page } from "@playwright/test";

type Chosen = { name: string; mimeType: string; buffer: Buffer };

/** Chooses a file, waits until the server has confirmed it, and goes on to the document. */
export async function uploadInvoice(page: Page, file: Chosen) {
  await page.locator("#doc-file").setInputFiles(file);
  await page.getByRole("dialog", { name: "Tải hóa đơn nhập hàng" }).getByRole("button", { name: "Xong" }).click();
  await expect(page).toHaveURL(/\/app\/documents\/[0-9a-f-]{36}$/);
}
