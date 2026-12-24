import { z } from "zod";

/** Arc Testnet only. Hard-coded so an env change can never point writes at another chain. */
export const ARC_TESTNET_CHAIN_ID = 5042002;

const bool = z
  .enum(["true", "false", ""])
  .default("false")
  .transform((v) => v === "true");

const schema = z
  .object({
    APP_ENV: z.enum(["local", "staging", "testnet-demo"]).default("local"),
    APP_URL: z.url().default("http://localhost:3000"),
    DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
    AUTH_SECRET: z.string().min(32, "AUTH_SECRET must be at least 32 characters"),
    GOOGLE_CLIENT_ID: z.string().optional().default(""),
    GOOGLE_CLIENT_SECRET: z.string().optional().default(""),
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
    // private document storage (local driver); empty = <repo>/.data/documents
    STORAGE_LOCAL_DIR: z.string().optional().default(""),
    IMPORT_MAX_ROWS: z.coerce.number().int().min(1).max(20_000).default(2000),
  })
  .superRefine((v, ctx) => {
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

/** Tests only: re-read process.env on the next getEnv() call. */
export function resetEnvCacheForTests() {
  cached = null;
}
/** Magic links are printed to the server console only in local development. */
export const devEmailTransport = () => getEnv().APP_ENV === "local";
