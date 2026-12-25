import { storageConfigProblems } from "@stockai/documents/storage";
import { z } from "zod";

/** Arc Testnet only. Hard-coded so an env change can never point writes at another chain. */
export const ARC_TESTNET_CHAIN_ID = 5042002;

const bool = z
  .enum(["true", "false", ""])
  .default("false")
  .transform((v) => v === "true");

const schema = z
  .object({
    // "production" is the VND store app. It does not add a mainnet: the chain id below is fixed to Arc Testnet.
    APP_ENV: z.enum(["local", "staging", "testnet-demo", "production"]).default("local"),
    APP_URL: z.url().default("http://localhost:3000"),
    // runtime connection (Neon: the pooled host). DIRECT_URL is for migrations and is not needed by the web app.
    DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
    AUTH_SECRET: z.string().min(32, "AUTH_SECRET must be at least 32 characters"),
    GOOGLE_CLIENT_ID: z.string().optional().default(""),
    GOOGLE_CLIENT_SECRET: z.string().optional().default(""),
    // Sign-in email. Without a provider, email sign-in is off outside APP_ENV=local and the login page says so.
    EMAIL_PROVIDER: z.enum(["", "resend"]).default(""),
    EMAIL_FROM: z.string().optional().default(""),
    RESEND_API_KEY: z.string().optional().default(""),
    ENABLE_ARC_TESTNET: bool,
    CHAIN_MODE: z.enum(["disabled", "mock", "testnet"]).default("disabled"),
    ARC_CHAIN_ID: z.coerce.number().int().optional(),
    // Read-only Arc Testnet RPC for balances; empty = the public endpoint from viem's arcTestnet chain.
    ARC_RPC_URL: z.string().optional().default(""),
    // Circle server API key (developer-controlled executor, M5). Never sent to the browser.
    CIRCLE_API_KEY: z.string().optional().default(""),
    // Circle Modular Wallets (owner wallet, passkey). The client key is a frontend key bound to the app's domain.
    CIRCLE_CLIENT_KEY: z.string().optional().default(""),
    CIRCLE_CLIENT_URL: z.url().default("https://modular-sdk.circle.com/v1/rpc/w3s/buidl"),
    NEXT_PUBLIC_ARC_EXPLORER: z.url().default("https://explorer.testnet.arc.io"),
    // CSV import limits (spec §4: configurable)
    IMPORT_MAX_BYTES: z.coerce.number().int().min(1024).max(10 * 1024 * 1024).default(1024 * 1024),
    // private document storage: local disk for development, Cloudflare R2 for staging and production (ADR-004)
    STORAGE_DRIVER: z.enum(["local", "r2"]).default("local"),
    // local driver only; empty = <repo>/.data/documents
    STORAGE_LOCAL_DIR: z.string().optional().default(""),
    STORAGE_ENDPOINT: z.string().optional().default(""),
    STORAGE_BUCKET: z.string().optional().default(""),
    STORAGE_REGION: z.string().optional().default("auto"),
    STORAGE_ACCESS_KEY: z.string().optional().default(""),
    STORAGE_SECRET_KEY: z.string().optional().default(""),
    // Read-only assistant (DeepSeek). Off without a key. "mock" gives labelled sample answers in local development.
    LLM_API_KEY: z.string().trim().optional().default(""),
    LLM_MODEL: z.string().trim().regex(/^(deepseek-[a-z0-9.-]{1,40})?$/, "Must be a DeepSeek model name").default(""),
    AI_MODE: z.enum(["", "mock", "deepseek", "off"]).default(""),
    // Reference exchange rates (ADR-005). Empty = Frankfurter, then ExchangeRate-API; neither needs a key.
    FX_PROVIDER: z.enum(["", "frankfurter", "exchangerate-api", "mock", "off"]).default(""),
    IMPORT_MAX_ROWS: z.coerce.number().int().min(1).max(20_000).default(2000),
  })
  .superRefine((v, ctx) => {
    const bad = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    for (const p of storageConfigProblems(v)) bad("STORAGE_DRIVER", p);
    if (v.EMAIL_PROVIDER === "resend") {
      if (!v.RESEND_API_KEY) bad("RESEND_API_KEY", "Required for EMAIL_PROVIDER=resend");
      if (!/^[^<>\r\n]*<[^\s<>@]+@[^\s<>@]+>$|^[^\s<>@]+@[^\s<>@]+$/.test(v.EMAIL_FROM)) bad("EMAIL_FROM", "Must be an address, or Name <address>");
    }
    if (v.AI_MODE === "mock" && v.APP_ENV !== "local") bad("AI_MODE", "mock is for local development only");
    if (v.FX_PROVIDER === "mock" && v.APP_ENV !== "local") bad("FX_PROVIDER", "mock is for local development only");
    if (v.AI_MODE === "deepseek" && !v.LLM_API_KEY) bad("LLM_API_KEY", "Required for AI_MODE=deepseek");
    if (hosted(v.APP_ENV)) {
      if (new URL(v.APP_URL).protocol !== "https:") bad("APP_URL", "Must be the public https URL of this deployment");
      // a function's disk disappears after the request: files saved there would be lost
      if (v.STORAGE_DRIVER !== "r2") bad("STORAGE_DRIVER", "Must be r2 on Vercel and in production");
      if (v.APP_ENV === "local") bad("APP_ENV", "Must not be local on a hosted deployment (it shows sign-in links on the page)");
      if (/@(localhost|127\.0\.0\.1)[:/]/.test(v.DATABASE_URL)) bad("DATABASE_URL", "Must not be a local database");
    }
    if (v.ARC_CHAIN_ID !== undefined && v.ARC_CHAIN_ID !== ARC_TESTNET_CHAIN_ID) {
      ctx.addIssue({ code: "custom", path: ["ARC_CHAIN_ID"], message: `Only Arc Testnet (${ARC_TESTNET_CHAIN_ID}) is allowed` });
    }
    if (v.ARC_RPC_URL && !/^https:\/\//.test(v.ARC_RPC_URL)) {
      ctx.addIssue({ code: "custom", path: ["ARC_RPC_URL"], message: "Must be an https URL" });
    }
    const circle = new URL(v.CIRCLE_CLIENT_URL);
    if (circle.protocol !== "https:" || !(circle.hostname === "circle.com" || circle.hostname.endsWith(".circle.com"))) {
      // the client key is sent to this host, so it must be Circle's
      ctx.addIssue({ code: "custom", path: ["CIRCLE_CLIENT_URL"], message: "Must be an https://*.circle.com URL" });
    }
    if (Boolean(v.GOOGLE_CLIENT_ID) !== Boolean(v.GOOGLE_CLIENT_SECRET)) {
      ctx.addIssue({ code: "custom", path: ["GOOGLE_CLIENT_ID"], message: "Set both Google client id and secret, or neither" });
    }
  });

/** Runs on Vercel, or is the production app wherever it runs. */
function hosted(appEnv: string) {
  return process.env.VERCEL === "1" || appEnv === "production";
}

export type Env = z.infer<typeof schema>;

let cached: Env | null = null;

/** Parsed lazily so `next build` does not need runtime secrets. Throws with field names only, never values. */
export function getEnv(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment: ${fields}`);
  }
  cached = parsed.data;
  return cached;
}

export const googleEnabled = () => Boolean(getEnv().GOOGLE_CLIENT_ID);
/** Circle Modular Wallets (passkey): only with the Arc Testnet flag on and a client key set. */
export const circleWalletsConfigured = () => {
  const e = getEnv();
  return e.ENABLE_ARC_TESTNET && Boolean(e.CIRCLE_CLIENT_KEY);
};

export const assistantMode = (): "deepseek" | "mock" | null => {
  const e = getEnv();
  if (e.AI_MODE === "mock") return "mock";
  return e.AI_MODE !== "off" && e.LLM_API_KEY ? "deepseek" : null;
};

/** Tests only: re-read process.env on the next getEnv() call. */
export function resetEnvCacheForTests() {
  cached = null;
}
/** Email sign-in works: printed link in local development, a real provider anywhere else. */
export const emailEnabled = () => devEmailTransport() || getEnv().EMAIL_PROVIDER !== "";
/** Magic links are printed to the server console only in local development. */
export const devEmailTransport = () => getEnv().APP_ENV === "local";
