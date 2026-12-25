// Writes contracts/deployments/arc-testnet.json from Foundry's broadcast file, after comparing the chain with the local build.
// Only public facts: addresses, transaction, block, commit. Everything is read from the network, nothing is assumed.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
const root = new URL("..", import.meta.url);
// always the public network, whatever ARC_RPC_URL says: a deployment to a local copy of the chain must never be recorded
const rpc = "https://rpc.testnet.arc.io";
const call = async (method, params) => {
  const r = await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }).then((x) => x.json());
  if (r.error) throw new Error(`${method}: ${r.error.message}`);
  return r.result;
};
const run = JSON.parse(readFileSync(new URL("broadcast/DeployFactory.s.sol/5042002/run-latest.json", root), "utf8"));
const tx = run.transactions.find((t) => t.contractName === "MerchantVaultFactory" && t.transactionType === "CREATE");
if (!tx) throw new Error("no factory deployment in the broadcast file");
if (Number(await call("eth_chainId", [])) !== 5042002) throw new Error("this is not Arc Testnet");
const receipt = await call("eth_getTransactionReceipt", [tx.hash]);
if (!receipt || receipt.status !== "0x1") throw new Error(`transaction ${tx.hash} did not succeed`);
const code = await call("eth_getCode", [receipt.contractAddress, "latest"]);
// immutable values are filled in at deployment: compare everything around them
const artifact = JSON.parse(readFileSync(new URL("out/MerchantVaultFactory.sol/MerchantVaultFactory.json", root), "utf8")).deployedBytecode;
const mask = (hex) => {
  const b = Buffer.from(hex.slice(2), "hex");
  for (const refs of Object.values(artifact.immutableReferences ?? {})) for (const { start, length } of refs) b.fill(0, start, start + length);
  return b.toString("hex");
};
if (mask(code) !== mask(artifact.object)) throw new Error("the code on the chain is not the code of this build");
const out = new URL("deployments/arc-testnet.json", root);
mkdirSync(new URL(".", out), { recursive: true });
const earlier = existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) : [];
const entry = {
  contract: "MerchantVaultFactory", chainId: 5042002, address: receipt.contractAddress, transaction: tx.hash, block: Number(receipt.blockNumber), deployer: receipt.from,
  constructorArgs: tx.arguments, compiler: "solc 0.8.30, optimizer 200, shanghai", commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  explorer: `https://explorer.testnet.arc.io/tx/${tx.hash}`,
};
writeFileSync(out, `${JSON.stringify([...earlier, entry], null, 2)}\n`);
console.log(`Checked on the chain and recorded in contracts/deployments/arc-testnet.json\nARC_FACTORY_ADDRESS=${receipt.contractAddress}`);
