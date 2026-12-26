import { readFileSync } from "node:fs";
import { DEFAULT_RPC, isLocalRpc } from "@stockai/chain";
import { parse } from "dotenv";

/**
 * Settings of the payment worker (ADR-006). It holds the executor's credentials and nothing else: no document
 * storage, no sign-in secrets, no language model key, no owner or supplier key. The OCR and forecast worker in turn
 * refuses to start with Circle credentials.
 */
export const FORBIDDEN_SECRETS = ["AUTH_SECRET", "GOOGLE_CLIENT_SECRET", "RESEND_API_KEY", "GMAIL_APP_PASSWORD", "LLM_API_KEY", "STORAGE_ACCESS_KEY", "STORAGE_SECRET_KEY", "DIRECT_URL", "DEPLOYER_PRIVATE_KEY"] as const;
const ALLOWED = [
  "APP_ENV", "DATABASE_URL", "DATABASE_POOL_MAX", "ENABLE_ARC_TESTNET", "ARC_RPC_URL", "ARC_FACTORY_ADDRESS", "ARC_EXECUTOR_ADDRESS", "ARC_RESOLVER_ADDRESS",
  "CIRCLE_API_KEY", "CIRCLE_ENTITY_SECRET", "CIRCLE_EXECUTOR_WALLET_ID", "LOCAL_EXECUTOR_KEY", "PAYMENT_POLL_MS", "PAYMENT_HEALTH_PORT",
] as const;

/** Local development shares one .env with the web app. Only this worker's own settings are taken from it. */
export function loadLocalEnv(file: string, env: NodeJS.ProcessEnv = process.env) {
  let values: Record<string, string>;
  try {
    values = parse(readFileSync(file));
  } catch {
    return;
  }
  for (const k of ALLOWED) if (values[k] !== undefined && env[k] === undefined) env[k] = values[k];
}

export type PaymentConfig = {
  databaseUrl: string; rpcUrl: string; factory: `0x${string}`; executorAddress: `0x${string}`; pollMs: number; healthPort: number; healthHost: string; hosted: boolean;
  signer: { kind: "circle"; apiKey: string; entitySecret: string; walletId: string } | { kind: "local"; key: `0x${string}` } | null;
};

/** Throws with setting names only, never values. */
export function readConfig(env: NodeJS.ProcessEnv = process.env): PaymentConfig {
  const problems: string[] = [];
  const hosted = Boolean(env.RAILWAY_ENVIRONMENT_ID || env.RAILWAY_ENVIRONMENT_NAME) || (Boolean(env.APP_ENV) && env.APP_ENV !== "local");
  const address = (k: string) => {
    if (!/^0x[0-9a-fA-F]{40}$/.test(env[k] ?? "")) problems.push(`${k} must be a 0x address`);
    return env[k] as `0x${string}`;
  };
  if (!env.DATABASE_URL) problems.push("DATABASE_URL is required");
  if (env.ENABLE_ARC_TESTNET !== "true") problems.push("ENABLE_ARC_TESTNET must be true");
  const rpcUrl = env.ARC_RPC_URL || DEFAULT_RPC;
  const local = isLocalRpc(rpcUrl);
  if (!/^https:\/\//.test(rpcUrl) && (hosted || !local)) problems.push("ARC_RPC_URL must be an https URL");
  if (hosted) {
    const extra = FORBIDDEN_SECRETS.filter((k) => env[k]);
    if (extra.length > 0) problems.push(`remove from this service: ${extra.join(", ")}`);
    if (local) problems.push("ARC_RPC_URL must not be a local chain on a hosted worker");
  }
  const circle = [env.CIRCLE_API_KEY, env.CIRCLE_ENTITY_SECRET, env.CIRCLE_EXECUTOR_WALLET_ID];
  let signer: PaymentConfig["signer"] = null;
  if (env.LOCAL_EXECUTOR_KEY) {
    if (hosted || !local || !/^0x[0-9a-fA-F]{64}$/.test(env.LOCAL_EXECUTOR_KEY)) problems.push("LOCAL_EXECUTOR_KEY is only for a chain on this computer");
    else signer = { kind: "local", key: env.LOCAL_EXECUTOR_KEY as `0x${string}` };
  } else if (circle.every(Boolean)) {
    if (local) problems.push("Circle cannot reach a local chain: use LOCAL_EXECUTOR_KEY there");
    // Circle marks its keys; a production key would act on another network
    if (!env.CIRCLE_API_KEY!.startsWith("TEST_API_KEY:")) problems.push("CIRCLE_API_KEY must be a testnet key (TEST_API_KEY:…)");
    if (!/^[0-9a-fA-F]{64}$/.test(env.CIRCLE_ENTITY_SECRET!)) problems.push("CIRCLE_ENTITY_SECRET must be 64 hex characters");
    signer = { kind: "circle", apiKey: env.CIRCLE_API_KEY!, entitySecret: env.CIRCLE_ENTITY_SECRET!, walletId: env.CIRCLE_EXECUTOR_WALLET_ID! };
  } else if (circle.some(Boolean)) problems.push("Set CIRCLE_API_KEY, CIRCLE_ENTITY_SECRET and CIRCLE_EXECUTOR_WALLET_ID together");
  const factory = address("ARC_FACTORY_ADDRESS");
  const executorAddress = address("ARC_EXECUTOR_ADDRESS");
  if (problems.length > 0) throw new Error(`Invalid payment worker configuration: ${problems.join("; ")}`);
  const int = (raw: string | undefined, fallback: number, min: number, max: number) => (raw && Number.isInteger(Number(raw)) ? Math.min(Math.max(Number(raw), min), max) : fallback);
  return {
    databaseUrl: env.DATABASE_URL!, rpcUrl, factory, executorAddress, hosted, signer, pollMs: int(env.PAYMENT_POLL_MS, 10_000, 200, 300_000),
    healthPort: int(env.PAYMENT_HEALTH_PORT || env.PORT, 0, 0, 65_535), healthHost: hosted ? "::" : "127.0.0.1",
  };
}
