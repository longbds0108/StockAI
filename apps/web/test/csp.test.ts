import { describe, expect, it } from "vitest";
import nextConfig from "@/next.config";

const rules = async () => (await nextConfig.headers!()) as { source: string; headers: { key: string; value: string }[] }[];
/** the pattern of the rule, as next.config writes it: one group with a regular expression */
const covers = (source: string, path: string) => new RegExp(`^/${/^\/:path\((.*)\)$/.exec(source)![1]}$`).test(path);
const policyFor = async (path: string) => {
  const found = (await rules()).filter((r) => covers(r.source, path)).flatMap((r) => r.headers).filter((h) => /^content-security-policy/i.test(h.key));
  return found.map((h) => [h.key, h.value] as const);
};
const directives = (value: string) => new Map(value.split(";").map((d) => d.trim().split(/\s+/)).map(([name, ...sources]) => [name!, sources]));

describe("content security policy of the pages", () => {
  it("is reported and not enforced, on every page", async () => {
    for (const path of ["/", "/login", "/supplier", "/resolver", "/app/orders/1", "/docs"]) {
      const p = await policyFor(path);
      expect(p.map(([k]) => k), path).toEqual(["Content-Security-Policy-Report-Only"]);
    }
  });

  it("names only what the code uses, and no address of ours that is not public", async () => {
    const d = directives((await policyFor("/"))[0]![1]);
    expect(d.get("default-src")).toEqual(["'self'"]);
    expect(d.get("object-src")).toEqual(["'none'"]);
    expect(d.get("frame-src")).toEqual(["'self'", "https://pw-auth.circle.com"]);
    expect(d.get("connect-src")).toEqual(["'self'", "https://*.r2.cloudflarestorage.com"]);
    expect(d.get("form-action")).toEqual(["'self'", "https://accounts.google.com"]);
    expect(d.get("frame-ancestors")).toEqual(["'none'"]);
    // eval is for React's development build only; the test runs as neither
    expect(d.get("script-src")).toEqual(["'self'", "'unsafe-inline'"]);
    for (const [name, sources] of d) for (const s of sources) expect(["*", "https:", "http:"], name).not.toContain(s);
  });

  it("leaves the private document file with its own policy", async () => {
    expect(await policyFor("/api/v1/stores/11111111-1111-4111-8111-111111111111/documents/22222222-2222-4222-8222-222222222222/file")).toEqual([]);
  });
});
