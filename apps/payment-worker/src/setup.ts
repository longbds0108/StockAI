/** Helpers of scripts/create-executor.ts, apart from it so that they can be tested. */

/** Replaces the line NAME=… of an .env text, or adds it at the end. Every other line stays as it is. */
export function setEnvValue(text: string, name: string, value: string): string {
  if (!/^[A-Z][A-Z0-9_]*$/.test(name) || !/^[\w:.\-]+$/.test(value)) throw new Error(`${name} cannot be written to .env`);
  const line = `${name}=${value}`;
  const re = new RegExp(`^[ \\t]*${name}[ \\t]*=.*$`, "m");
  if (re.test(text)) return text.replace(re, () => line);
  return `${text}${text === "" || text.endsWith("\n") ? "" : "\n"}${line}\n`;
}

/** Why the executor cannot be created with these settings; null when it can. Never contains a value. */
export function setupProblem(env: Record<string, string | undefined>): string | null {
  if (!env.CIRCLE_API_KEY) return "CIRCLE_API_KEY is not in .env. Create a testnet key at console.circle.com and paste it there yourself.";
  if (!env.CIRCLE_API_KEY.startsWith("TEST_API_KEY:")) return "CIRCLE_API_KEY is not a testnet key (it must start with TEST_API_KEY:).";
  if (env.CIRCLE_ENTITY_SECRET && !/^[0-9a-fA-F]{64}$/.test(env.CIRCLE_ENTITY_SECRET)) return "CIRCLE_ENTITY_SECRET in .env is not 64 hex characters.";
  if (env.CIRCLE_EXECUTOR_WALLET_ID) return "an executor wallet is already set in .env. Remove CIRCLE_EXECUTOR_WALLET_ID only if you want another one.";
  return null;
}
