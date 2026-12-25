import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { logEvent, redact, safeErrorMessage } from "./log";

const TOKEN = randomBytes(32).toString("base64url"); // the shape of a supplier link token

describe("log redaction", () => {
  it.each([
    ["path link", `GET /supplier/${TOKEN} 200`],
    ["fragment link", `https://app.example/supplier#${TOKEN}`],
    ["old API path", `/api/v1/supplier-links/${TOKEN}`],
    ["bare token", `lookup failed for ${TOKEN}`],
    ["bearer header", `authorization: Bearer ${TOKEN}`],
    ["sign-in link", `/api/auth/callback/email?callbackUrl=%2Fapp&token=${TOKEN}&email=a%40b.vn`],
  ])("removes the token: %s", (_n, text) => {
    expect(redact(text)).not.toContain(TOKEN);
  });

  it("removes database passwords and presigned query strings but keeps the host and path", () => {
    expect(redact("connect postgresql://web:s3cr3t@ep-x-pooler.neon.tech/app?sslmode=require")).toBe("connect postgresql://[redacted]@ep-x-pooler.neon.tech/app?sslmode=require");
    const signed = redact("PUT https://acc.r2.cloudflarestorage.com/b/uploads/k?X-Amz-Algorithm=AWS4&X-Amz-Signature=abcdef failed");
    expect(signed).toBe("PUT https://acc.r2.cloudflarestorage.com/b/uploads/k?[redacted] failed");
  });

  it("keeps what operators need: ids, hashes and codes", () => {
    const text = `document 11111111-1111-4111-8111-111111111111 sha ${"a1".repeat(32)} code P2028`;
    expect(redact(text)).toBe(text);
  });

  it("log lines are single-line JSON and are redacted", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    logEvent("error", "api.unhandled", { detail: safeErrorMessage(new Error(`bad\n${TOKEN}`)) });
    const line = String(spy.mock.calls[0]![0]);
    spy.mockRestore();
    expect(JSON.parse(line)).toMatchObject({ level: "error", msg: "api.unhandled" });
    expect(line).not.toContain(TOKEN);
    expect(line).not.toContain("\n");
  });
});
