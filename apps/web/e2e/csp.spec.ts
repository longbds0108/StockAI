import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { expect, test } from "@playwright/test";
import { enterCode } from "./sign-in";
import { uploadInvoice } from "./upload";

/** The policy blocks nothing yet. This says whether it would: a real browser reports what does not fit it. */
test("pages, the 3D picture, sign-in, the workspace and an upload fit the reported policy", async ({ page }) => {
  const broken: string[] = [];
  await page.exposeFunction("__csp", (v: string) => void broken.push(v));
  await page.addInitScript(() => document.addEventListener("securitypolicyviolation", (e) => (window as unknown as { __csp: (v: string) => void }).__csp(`${location.pathname}: ${e.effectiveDirective} ${e.blockedURI} ${e.sourceFile}`)));

  const home = await page.goto("/");
  expect(home!.headers()["content-security-policy-report-only"]).toContain("default-src 'self'");
  expect(home!.headers()["content-security-policy"]).toBeUndefined();
  await page.waitForTimeout(4_000); // the moving warehouse starts after the page
  for (const path of ["/docs", "/supplier#x", "/resolver#x"]) await page.goto(path);

  await page.goto("/login");
  await page.getByLabel("Email").fill(`csp-${randomUUID().slice(0, 8)}@e2e.local`);
  await enterCode(page);
  await page.getByLabel("Tên cửa hàng").fill("CSP E2E (SYNTHETIC)");
  await page.getByRole("button", { name: "Tạo cửa hàng" }).click();
  await expect(page).toHaveURL(/\/app\/setup/);
  for (const path of ["dashboard", "products", "inventory", "sales", "forecast", "suppliers", "quotes", "orders", "treasury", "finance", "disputes", "transactions", "settings", "agent"]) {
    expect((await page.goto(`/app/${path}`))!.status(), path).toBe(200);
  }
  await page.goto("/app/documents");
  // a photo: its preview is a blob: address, and the document page shows the original from its own route
  const buffer = await sharp({ create: { width: 320, height: 420, channels: 3, background: "#ffffff" } }).png().toBuffer();
  const file = page.waitForResponse((r) => /\/documents\/[^/]+\/file$/.test(new URL(r.url()).pathname));
  await uploadInvoice(page, { name: "hoa-don-synthetic.png", mimeType: "image/png", buffer });
  const own = (await file).headers();
  expect(own["content-security-policy"]).toBe("default-src 'none'; img-src 'self'; frame-ancestors 'self'; sandbox");
  expect(own["content-security-policy-report-only"]).toBeUndefined();
  await page.waitForTimeout(500);
  expect(broken).toEqual([]);
  // and the listener does hear a misfit, so an empty list means something
  await page.evaluate(() => void (new Image().src = "https://csp-control.invalid/x.png"));
  await expect.poll(() => broken.join()).toContain("img-src https://csp-control.invalid");
});
