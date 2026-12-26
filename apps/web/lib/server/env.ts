import { storageConfigProblems } from "@stockai/documents/storage";
import { isLocalRpc } from "@stockai/chain/constants";
import { z } from "zod";

/** Arc Testnet only. Hard-coded so an env change can never point writes at another chain. */
export const ARC_TESTNET_CHAIN_ID = 5042002;

const bool = z
  .enum(["true", "false", ""])
  .default("false")
  .transform((v) => v === "true");

const address = z.string().trim().regex(/^(0x[0-9a-fA-F]{40})?$/, "Must be a 0x address").default("");

const schema = z
  .object({
    // "production" is the public site. It does not add a mainnet: the chain id above is fixed to Arc Testnet.
    APP_ENV: z.enum(["local", "staging", "testnet-demo", "production"]).default("local"),
    APP_URL: z.url().default("http://localhost:3000"),
    // runtime connection (Neon: the pooled host). DIRECT_URL is for migrations and is not needed by the web app.
    DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
    AUTH_SECRET: z.string().min(32, "AUTH_SECRET must be at least 32 characters"),
    GOOGLE_CLIENT_ID: z.string().optional().default(""),
    GOOGLE_CLIENT_SECRET: z.string().optional().default(""),
    // Sign-in email. Without a provider, email sign-in is off outside APP_ENV=local and the login page says so.
    EMAIL_PROVIDER: z.enum(["", "gmail", "resend"]).default(""),
    // gmail: the account that sends, and an app password of it (Google shows it in four groups; the spaces do not count)
    GMAIL_USER: z.string().trim().optional().default(""),
    GMAIL_APP_PASSWORD: z.string().optional().default("").transform((v) => v.replace(/\s/g, "")),
    EMAIL_FROM: z.string().optional().default(""),
    RESEND_API_KEY: z.string().optional().default(""),
    ENABLE_ARC_TESTNET: bool,
    ARC_CHAIN_ID: z.coerce.number().int().optional(),
    // Read-only Arc Testnet RPC for balances; empty = https://rpc.testnet.arc.io.
    ARC_RPC_URL: z.string().optional().default(""),
    // Public addresses: the deployed factory, the executor wallet (Circle, used by the payment worker only) and the
    // resolver. The web app never holds the entity secret, without which nobody can act for the executor (ADR-009).
    ARC_FACTORY_ADDRESS: address,
    ARC_EXECUTOR_ADDRESS: address,
    ARC_RESOLVER_ADDRESS: address,
    // Circle user-controlled wallets: the owner's wallet, opened with a code sent by email. The app id is public.
    CIRCLE_APP_ID: z.string().trim().regex(/^([0-9a-f-]{36})?$/i, "Must be the App ID of Circle's console").optional().default(""),
    CIRCLE_API_KEY: z.string().trim().optional().default(""),
    CIRCLE_API_URL: z.url().default("https://api.circle.com"),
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
    IMPORT_MAX_ROWS: z.coerce.number().int().min(1).max(20_000).default(2000),
  })
  .superRefine((v, ctx) => {
    const bad = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    for (const p of storageConfigProblems(v)) bad("STORAGE_DRIVER", p);
    if (v.EMAIL_PROVIDER === "gmail") {
      if (!/^[^\s<>@,;"]+@[^\s<>@,;"]+$/.test(v.GMAIL_USER)) bad("GMAIL_USER", "Must be the address of the Gmail account that sends the codes");
      if (!/^[a-z]{16}$/i.test(v.GMAIL_APP_PASSWORD)) bad("GMAIL_APP_PASSWORD", "Must be an app password of 16 letters, not the password of the account");
    }
    if (v.EMAIL_PROVIDER === "resend") {
      if (!v.RESEND_API_KEY) bad("RESEND_API_KEY", "Required for EMAIL_PROVIDER=resend");
      if (!/^[^<>\r\n]*<[^\s<>@]+@[^\s<>@]+>$|^[^\s<>@]+@[^\s<>@]+$/.test(v.EMAIL_FROM)) bad("EMAIL_FROM", "Must be an address, or Name <address>");
    }
    if (v.AI_MODE === "mock" && v.APP_ENV !== "local") bad("AI_MODE", "mock is for local development only");
    if (v.AI_MODE === "deepseek" && !v.LLM_API_KEY) bad("LLM_API_KEY", "Required for AI_MODE=deepseek");
    if (hosted(v.APP_ENV)) {
      if (new URL(v.APP_URL).protocol !== "https:") bad("APP_URL", "Must be the public https URL of this deployment");
      // a function's disk disappears after the request: files saved there would be lost
      if (v.STORAGE_DRIVER !== "r2") bad("STORAGE_DRIVER", "Must be r2 on Vercel and in production");
      if (v.APP_ENV === "local") bad("APP_ENV", "Must not be local on a hosted deployment (it shows sign-in codes on the page)");
      if (/@(localhost|127\.0\.0\.1)[:/]/.test(v.DATABASE_URL)) bad("DATABASE_URL", "Must not be a local database");
    }
    if (v.ARC_CHAIN_ID !== undefined && v.ARC_CHAIN_ID !== ARC_TESTNET_CHAIN_ID) {
      ctx.addIssue({ code: "custom", path: ["ARC_CHAIN_ID"], message: `Only Arc Testnet (${ARC_TESTNET_CHAIN_ID}) is allowed` });
    }
    // a chain on this computer is allowed for local development and tests; its transactions are marked as local
    if (v.ARC_RPC_URL && !/^https:\/\//.test(v.ARC_RPC_URL) && !(v.APP_ENV === "local" && isLocalRpc(v.ARC_RPC_URL))) bad("ARC_RPC_URL", "Must be an https URL");
    const parties = [v.ARC_FACTORY_ADDRESS, v.ARC_EXECUTOR_ADDRESS, v.ARC_RESOLVER_ADDRESS].filter(Boolean).map((a) => a.toLowerCase());
    if (new Set(parties).size !== parties.length) bad("ARC_EXECUTOR_ADDRESS", "Factory, executor and resolver must be three different addresses");
    // Circle marks its keys; a production key would act on another network
    if (v.CIRCLE_API_KEY && !v.CIRCLE_API_KEY.startsWith("TEST_API_KEY:")) bad("CIRCLE_API_KEY", "Must be a testnet key (TEST_API_KEY:…)");
    // the key is sent to this address, so it must be Circle's; tests use a simulation on this computer
    if (v.CIRCLE_API_URL !== "https://api.circle.com" && !(v.APP_ENV === "local" && isLocalRpc(v.CIRCLE_API_URL))) bad("CIRCLE_API_URL", "Must be https://api.circle.com");
    if (hosted(v.APP_ENV)) for (const k of FORBIDDEN_SECRETS) if (process.env[k]) bad(k, "Remove it from the web app");
    if (Boolean(v.GOOGLE_CLIENT_ID) !== Boolean(v.GOOGLE_CLIENT_SECRET)) {
      ctx.addIssue({ code: "custom", path: ["GOOGLE_CLIENT_ID"], message: "Set both Google client id and secret, or neither" });
    }
  });

/** Whoever holds these can act for the executor or the deployer. The web app never does; only names are ever printed. */
const FORBIDDEN_SECRETS = ["CIRCLE_ENTITY_SECRET", "DEPLOYER_PRIVATE_KEY"] as const;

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
/** The owner's wallet: only with the Arc Testnet flag on, Circle's App ID and a testnet key. */
export const circleWalletsConfigured = () => {
  const e = getEnv();
  return e.ENABLE_ARC_TESTNET && Boolean(e.CIRCLE_APP_ID && e.CIRCLE_API_KEY);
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
/** Email sign-in works: the code is shown on the page in local development, a real provider sends it anywhere else. */
export const emailEnabled = () => devEmailTransport() || getEnv().EMAIL_PROVIDER !== "";
/** Codes are shown and printed to the server console only in local development, and only while no provider is set. */
export const devEmailTransport = () => getEnv().APP_ENV === "local" && getEnv().EMAIL_PROVIDER === "";
