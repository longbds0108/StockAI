import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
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

describe("the RPC address", () => {
  // made-up keys, split so that secret scanners stay quiet
  const KEY = "FAKE" + "key0123456789abcdefXYZ";
  const QUERY = "FAKE" + "query987654321";
  const RPC = `https://user-name:FAKEpass99@rpc.example.com/v2/${KEY}/?apikey=${QUERY}&x=1`;
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ["viem's error", `HttpRequestError: HTTP request failed. Status: 401 URL: https://rpc.example.com/v2/${KEY} Request body: {"method":"eth_chainId"} Details: Unauthorized`],
    ["viem's error with line ends, inside JSON", JSON.stringify({ detail: `HTTP request failed.\n\nURL: https://rpc.example.com/v2/${KEY}\nRequest body: {"method":"eth_chainId"}` })],
    ["a web socket", `WebSocketRequestError: failed. URL: wss://rpc.example.com/${KEY}`],
  ])("is cut after the host, whatever is configured: %s", (_n, text) => {
    const out = redact(text);
    expect(out).not.toContain(KEY);
    expect(out).toContain("rpc.example.com");
  });

  it.each([
    ["the whole address in another sentence", `Failed to parse URL from ${RPC}`],
    ["the address without its last slash or query", `fetch https://rpc.example.com/v2/${KEY} failed`],
    ["the path alone", `GET /v2/${KEY} 429`],
    ["the key alone, as a provider answers", `{"error":"unknown api key ${KEY}"}`],
    ["the key of the query alone", `key ${QUERY} is over its limit`],
    ["the password alone", "FAKEpass99 was refused"],
  ])("never shows a key of ARC_RPC_URL: %s", (_n, text) => {
    vi.stubEnv("ARC_RPC_URL", RPC);
    const out = redact(text);
    for (const secret of [KEY, QUERY, "FAKEpass99"]) expect(out).not.toContain(secret);
    expect(redact(JSON.stringify({ text }))).not.toMatch(/FAKE/);
  });

  it("an address without a key, or one that cannot be read, changes nothing else", () => {
    const text = "rpc.testnet.arc.io answered 503 to eth_getLogs, order PO-2026-0001";
    for (const url of ["https://rpc.testnet.arc.io", "http://127.0.0.1:8545", "not a url", ""]) {
      vi.stubEnv("ARC_RPC_URL", url);
      expect(redact(text)).toBe(text);
    }
  });
});
