import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { initiateDeveloperControlledWalletsClient, registerEntitySecretCiphertext } from "@circle-fin/developer-controlled-wallets";
import { parse } from "dotenv";
import { setEnvValue, setupProblem } from "../src/setup";

/**
 * Creates the executor wallet at Circle, once (ADR-006 section 5). The owner runs it on their own computer:
 *   pnpm --filter @stockai/payment-worker setup:executor
 * Needs CIRCLE_API_KEY (a TEST_API_KEY) in the .env file at the root. It sends no blockchain transaction and moves no money.
 * The entity secret is made here, saved in .env and registered with Circle; it is never printed. Circle's recovery file goes to
 * .data/circle (ignored by Git): keep a copy of it somewhere safe and offline.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const envFile = path.join(root, ".env");
const recoveryDir = path.join(root, ".data/circle");

const read = () => parse(readFileSync(envFile));
function save(name: string, value: string) {
  // written next to the file and moved into place: a crash never leaves half a file
  const tmp = `${envFile}.tmp`;
  writeFileSync(tmp, setEnvValue(readFileSync(envFile, "utf8"), name, value), { mode: 0o600 });
  renameSync(tmp, envFile);
  chmodSync(envFile, 0o600);
}
function stop(message: string): never {
  console.error(`STOP: ${message}`);
  process.exit(1);
}

if (!existsSync(envFile)) stop("there is no .env file at the root of the project.");
const env = read();
const problem = setupProblem(env);
if (problem) stop(problem);
const apiKey = env.CIRCLE_API_KEY!;

const rl = createInterface({ input: process.stdin, output: process.stdout });
console.log("This creates one wallet at Circle for Arc Testnet. No transaction is sent.");
const answer = await rl.question(env.CIRCLE_ENTITY_SECRET ? "The entity secret in .env is used. Type yes to continue: " : "A new entity secret is made and registered with your Circle account. Type yes to continue: ");
rl.close();
if (answer.trim().toLowerCase() !== "yes") stop("nothing was changed.");

const quiet = async <T>(what: string, run: () => Promise<T>): Promise<T> => {
  try {
    return await run();
  } catch (e) {
    // the SDK's error object carries the request with its key: only the message is shown
    return stop(`${what}: ${String((e as Error).message).slice(0, 200)}`);
  }
};

let entitySecret = env.CIRCLE_ENTITY_SECRET;
if (!entitySecret) {
  entitySecret = randomBytes(32).toString("hex");
  mkdirSync(recoveryDir, { recursive: true, mode: 0o700 });
  // saved first: a registered secret that nobody has any more would lock the account
  save("CIRCLE_ENTITY_SECRET", entitySecret);
  await quiet("Circle did not accept the entity secret. If your account already has one, put it in .env yourself", () => registerEntitySecretCiphertext({ apiKey, entitySecret: entitySecret!, recoveryFileDownloadPath: recoveryDir }));
  console.log(`Registered. Circle's recovery file is in ${recoveryDir}. Copy it to a safe place outside this computer.`);
}

const client = initiateDeveloperControlledWalletsClient({ apiKey, entitySecret });
const setId = await quiet("Circle did not create the wallet set", async () => (await client.createWalletSet({ name: "StockAI executor (testnet)" })).data?.walletSet?.id);
if (!setId) stop("Circle returned no wallet set.");
// one ordinary account: the contract's checks read who sent the transaction
const wallet = await quiet("Circle did not create the wallet", async () => (await client.createWallets({ walletSetId: setId, blockchains: ["ARC-TESTNET"], count: 1, accountType: "EOA" })).data?.wallets?.[0]);
if (!wallet) stop("Circle returned no wallet.");
save("CIRCLE_EXECUTOR_WALLET_ID", wallet.id);
save("ARC_EXECUTOR_ADDRESS", wallet.address);
console.log(`
Done.
  Executor address: ${wallet.address}
  Wallet ID:        ${wallet.id}
Both are saved in .env. Next: send about 1 test USDC to the executor address from https://faucet.circle.com (Arc Testnet). It pays the network fee.
It never holds the store's money.`);
