import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AUDIT_ACTION_LABEL } from "@/lib/i18n/labels";

// Who may touch money is decided by which program holds which code and secret (ADR-006). These tests read the source.
const ROOT = path.resolve(__dirname, "../../..");
const SKIP = new Set(["node_modules", ".next", "dist", "generated", "out", "test-results"]);
function sources(dir: string): { file: string; text: string }[] {
  return readdirSync(path.join(ROOT, dir), { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && /\.(ts|tsx|mjs)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name))
    .map((e) => path.join(e.parentPath, e.name))
    .filter((f) => !f.split(path.sep).some((p) => SKIP.has(p)))
    .map((f) => ({ file: path.relative(ROOT, f), text: readFileSync(f, "utf8") }));
}
const matching = (files: { file: string; text: string }[], re: RegExp) => files.filter((f) => re.test(f.text)).map((f) => f.file);

describe("boundaries", () => {
  const web = ["app", "components", "lib"].flatMap((d) => sources(`apps/web/${d}`));
  const worker = sources("apps/worker/src");
  const payment = sources("apps/payment-worker/src");
  const libs = ["shared", "domain", "db", "documents", "forecast"].flatMap((p) => sources(`packages/${p}/src`));

  it("only the payment worker can pay: nobody else imports the executor code or Circle's server wallets", () => {
    expect(payment.length).toBeGreaterThan(2);
    expect(matching([...web, ...worker, ...libs], /developer-controlled-wallets|@stockai\/chain\/fund|CIRCLE_ENTITY_SECRET\s*[!)]/)).toEqual([]);
    expect(matching(payment, /developer-controlled-wallets/)).toEqual(["apps/payment-worker/src/circle.ts"]);
  });

  it("OCR, forecast and the assistant know nothing about the chain", () => {
    const assistant = web.filter((f) => /assistant/i.test(f.file) && f.file.includes("lib/server"));
    expect(assistant.length).toBeGreaterThan(0);
    expect(matching([...worker, ...libs, ...assistant], /from "(viem|@stockai\/chain)|services\/(treasury|escrow|resolver)/)).toEqual([]);
  });

  it("one network, no arbitrary calls, and no test chain in the product", () => {
    const all = [...web, ...payment, ...sources("packages/chain/src").filter((f) => !f.file.endsWith("testing.ts"))];
    // comments may say that there is no mainnet; code may not know one
    const code = all.map((f) => ({ ...f, text: f.text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "") }));
    expect(matching(code, /mainnet/i)).toEqual([]);
    expect(matching([...web, ...payment], /@stockai\/chain\/testing/)).toEqual([]);
    const routes = web.filter((f) => f.file.endsWith("route.ts"));
    expect(matching(routes, /callData|\bcalldata\b|sendTransaction|execute\(/i)).toEqual([]);
  });

  it("the activity log has a text for every action", () => {
    const known = new Set(Object.keys(AUDIT_ACTION_LABEL));
    const used = [...web, ...libs, ...worker, ...payment].flatMap((f) => [...f.text.matchAll(/action: "([a-z_]+\.[a-z_]+)"/g)].map((m) => m[1]!));
    expect(used.length).toBeGreaterThan(40);
    expect([...new Set(used)].filter((a) => !known.has(a))).toEqual([]);
  });

  it("the browser never loads server code", () => {
    const client = web.filter((f) => /^\s*"use client"/.test(f.text));
    expect(client.length).toBeGreaterThan(20);
    expect(client.filter((f) => /import (?!type )[^;]*from "(@\/lib\/server|@stockai\/db|@stockai\/chain\/db)/.test(f.text)).map((f) => f.file)).toEqual([]);
  });
});
