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
  })
  .superRefine((v, ctx) => {
    if (v.ARC_CHAIN_ID !== undefined && v.ARC_CHAIN_ID !== ARC_TESTNET_CHAIN_ID) {
      ctx.addIssue({ code: "custom", path: ["ARC_CHAIN_ID"], message: `Only Arc Testnet (${ARC_TESTNET_CHAIN_ID}) is allowed` });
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
/** Magic links are printed to the server console only in local development. */
export const devEmailTransport = () => getEnv().APP_ENV === "local";
