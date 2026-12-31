import { NextRequest } from "next/server";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { describe, expect, it } from "vitest";
import nextConfig from "@/next.config";
import * as pages from "@/proxy";

const REPORT = "content-security-policy-report-only";
const DOCUMENT_FILE = "/api/v1/stores/11111111-1111-4111-8111-111111111111/documents/22222222-2222-4222-8222-222222222222/file";
const PAGES = ["/", "/login", "/supplier", "/resolver", "/app/orders/1", "/docs", "/onboarding", "/no-such-page", "/apis", "/imagesque"];
const OTHERS = ["/api/v1/stores", "/api/health/ready", "/_next/static/chunks/a.js", "/_next/image", "/images/landing/a.webp", "/icon.svg"];

const rules = async () => (await nextConfig.headers!()) as { source: string; headers: { key: string; value: string }[] }[];
/** the pattern of a rule, as next.config writes it: one group with a regular expression */
const covers = (source: string, path: string) => new RegExp(`^/${/^\/:path\((.*)\)$/.exec(source)![1]}$`).test(path);
const fromConfig = async (path: string) =>
  (await rules()).filter((r) => covers(r.source, path)).flatMap((r) => r.headers).filter((h) => /^content-security-policy/i.test(h.key)).map((h) => [h.key.toLowerCase(), h.value] as const);
const byProxy = (path: string, headers: Record<string, string> = {}) => unstable_doesMiddlewareMatch({ config: pages.config, nextConfig, url: path, headers });
const answer = (path: string, headers: Record<string, string> = {}) => pages.proxy(new NextRequest(`http://localhost${path}`, { headers }));
const fromProxy = (path: string) => [...answer(path).headers].filter(([k]) => /^content-security-policy/.test(k));
/** every policy a browser gets for this path, whoever sets it */
const policiesFor = async (path: string) => [...(await fromConfig(path)), ...(byProxy(path) ? fromProxy(path) : [])];
const directives = (value: string) => new Map(value.split(";").map((d) => d.trim().split(/\s+/)).map(([name, ...sources]) => [name!, sources]));
const nonceOf = (value: string) => /'nonce-([^']+)'/.exec(value)?.[1];

describe("content security policy of the pages", () => {
  it("is reported and not enforced, once, on every page and on everything else", async () => {
    for (const path of [...PAGES, ...OTHERS]) expect((await policiesFor(path)).map(([k]) => k), path).toEqual([REPORT]);
  });

  it("names only what the code uses, and no address of ours that is not public", async () => {
    const value = (await policiesFor("/"))[0]![1];
    const d = directives(value);
    expect(d.get("default-src")).toEqual(["'self'"]);
    expect(d.get("object-src")).toEqual(["'none'"]);
    expect(d.get("frame-src")).toEqual(["'self'", "https://pw-auth.circle.com"]);
    expect(d.get("connect-src")).toEqual(["'self'", "https://*.r2.cloudflarestorage.com"]);
    expect(d.get("form-action")).toEqual(["'self'", "https://accounts.google.com"]);
    expect(d.get("frame-ancestors")).toEqual(["'none'"]);
    // eval is for React's development build only; the test runs as neither
    expect(d.get("script-src")).toEqual(["'self'", `'nonce-${nonceOf(value)}'`]);
    for (const [name, sources] of d) for (const s of sources) expect(["*", "https:", "http:"], name).not.toContain(s);
  });

  it("allows no inline script without a nonce, anywhere", async () => {
    for (const path of PAGES) expect(nonceOf((await policiesFor(path))[0]![1]), path).toBeTruthy();
    for (const path of OTHERS) expect(directives((await policiesFor(path))[0]![1]).get("script-src"), path).toEqual(["'self'"]);
    for (const path of [...PAGES, ...OTHERS]) expect(directives((await policiesFor(path))[0]![1]).get("script-src"), path).not.toContain("'unsafe-inline'");
  });

  it("leaves the private document file with its own policy", async () => {
    expect(await policiesFor(DOCUMENT_FILE)).toEqual([]);
  });
});

describe("nonce of the pages", () => {
  it("is new for every request and too long to guess", () => {
    const seen = Array.from({ length: 50 }, () => nonceOf(answer("/").headers.get(REPORT)!)!);
    expect(new Set(seen).size).toBe(50);
    for (const n of seen) expect(Buffer.from(n, "base64").length).toBeGreaterThanOrEqual(16);
  });

  it("reaches the page as the one the browser is told, whatever the visitor sends", () => {
    const res = answer("/login", { "x-nonce": "chosen", "content-security-policy": "script-src 'nonce-chosen'", [REPORT]: "script-src 'nonce-chosen'" });
    const policy = res.headers.get(REPORT)!;
    // NextResponse.next({ request }) carries the page's request headers under this prefix
    const page = (name: string) => res.headers.get(`x-middleware-request-${name}`);
    expect(page("x-nonce")).toBe(nonceOf(policy));
    expect(page(REPORT)).toBe(policy);
    expect(page("content-security-policy")).toBeNull();
    expect(policy).not.toContain("chosen");
    // the page itself does not learn less than before
    expect(answer("/", { "accept-language": "vi" }).headers.get("x-middleware-request-accept-language")).toBe("vi");
  });

  it("costs nothing where no page is made: data of a page already open, files, the API", () => {
    expect(byProxy("/app/orders", { rsc: "1" })).toBe(false);
    for (const path of [...OTHERS, DOCUMENT_FILE]) expect(byProxy(path), path).toBe(false);
  });
});
