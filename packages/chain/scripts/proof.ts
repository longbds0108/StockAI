import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getAddress, isAddress } from "viem";
import { assertChain, CHAIN_ID, chainClient, DEFAULT_RPC, explorerTx } from "../src/index";
import { collectProof } from "../src/proof";

/**
 * Writes docs/evidence/arc-proof.json: what a vault did on Arc Testnet, read from the network itself. Nothing in it can be
 * typed in: no event on the chain, no line in the file. Read-only, needs no key. Always the public network, never a local chain.
 *   pnpm proof <vault address>        (the address is on the Treasury page)
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const stop = (message: string): never => {
  console.error(`STOP: ${message}`);
  process.exit(1);
};
type Deployment = { address: string; transaction: string; block: number; commit: string };
const recorded = (): Deployment => {
  try {
    return (JSON.parse(readFileSync(path.join(root, "contracts/deployments/arc-testnet.json"), "utf8")) as Deployment[]).at(-1)!;
  } catch {
    return stop("no contract has been deployed yet (contracts/deployments/arc-testnet.json is missing). There is nothing to prove.");
  }
};
const deployment = recorded();
const vault = process.argv[2] ?? "";
if (!isAddress(vault)) stop("give the address of the vault: pnpm proof 0x…");
// a long history takes many requests, and the public network limits how fast they may come
const client = chainClient(DEFAULT_RPC, { retries: 7 });
await assertChain(client);
const proof = await collectProof(client, getAddress(deployment.address), getAddress(vault), BigInt(deployment.block));
const manifest = {
  kind: "Arc Testnet, read from the public network", chainId: CHAIN_ID, realMoney: false, units: "USDC amounts in millionths", readAt: new Date().toISOString(),
  codeCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
  factory: { address: deployment.address, transaction: deployment.transaction, commit: deployment.commit, explorer: explorerTx(deployment.transaction, DEFAULT_RPC) },
  ...proof,
};
writeFileSync(path.join(root, "docs/evidence/arc-proof.json"), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`${proof.events.length} events and ${proof.orders.length} orders read from Arc Testnet, written to docs/evidence/arc-proof.json`);
