/**
 * A chain on this computer for tests: Anvil with Arc Testnet's id, a mock USDC at the real address, and
 * plain wallets for everybody who signs. Nothing here ever reaches Arc Testnet. Not imported by application code.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createTestClient, createWalletClient, http, parseAbi, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { buildCalls, type VaultAction } from "./calls";
import { chainClient, type Ceilings } from "./client";
import { arcTestnet, CEILINGS, CHAIN_ID, USDC } from "./constants";
import { factoryAbi } from "./abi";

const out = fileURLToPath(new URL("../../../contracts/out/", import.meta.url));
const artifact = (file: string, name: string) => JSON.parse(readFileSync(join(out, file, `${name}.json`), "utf8")) as { bytecode: { object: Hex }; deployedBytecode: { object: Hex } };
const anvilPath = () => [process.env.ANVIL_BIN, join(homedir(), ".foundry/bin/anvil")].find((p) => p && existsSync(p)) ?? "anvil";
/** The local chain needs Foundry and the built contracts (pnpm --filter @stockai/contracts build). */
export const localChainReady = () => existsSync(join(out, "Tokens.sol/MockUSDC6.json")) && (anvilPath() !== "anvil" || process.env.ANVIL_ON_PATH === "1");

const mintAbi = parseAbi(["function mint(address to, uint256 amount)"]);

export async function startLocalChain(port: number, deployerKey?: Hex) {
  const rpcUrl = `http://127.0.0.1:${port}`;
  const child: ChildProcess = spawn(anvilPath(), ["--chain-id", String(CHAIN_ID), "--port", String(port), "--silent"], { stdio: "ignore" });
  const client = chainClient(rpcUrl, { pollingMs: 50 });
  for (let i = 0; ; i++) {
    if (await client.getChainId().then((id) => id === CHAIN_ID, () => false)) break;
    if (i > 100) throw new Error("the local chain did not start");
    await new Promise((r) => setTimeout(r, 100));
  }
  const admin = createTestClient({ chain: arcTestnet, mode: "anvil", transport: http(rpcUrl) });
  await admin.setCode({ address: USDC, bytecode: artifact("Tokens.sol", "MockUSDC6").deployedBytecode.object });

  /** a plain wallet with gas; its key exists only in this process */
  const wallet = async (key: Hex = generatePrivateKey()) => {
    const account = privateKeyToAccount(key);
    await admin.setBalance({ address: account.address, value: 10n ** 20n });
    return createWalletClient({ account, chain: arcTestnet, transport: http(rpcUrl) });
  };
  const deployer = await wallet(deployerKey);
  const deployFactory = async (ceilings: Ceilings) => {
    const hash = await deployer.deployContract({ abi: factoryAbi, bytecode: artifact("MerchantVaultFactory.sol", "MerchantVaultFactory").bytecode.object, args: [USDC, ceilings] });
    return (await client.waitForTransactionReceipt({ hash })).contractAddress!;
  };
  const factory = await deployFactory(CEILINGS);

  return {
    rpcUrl, client, admin, factory, deployFactory, wallet,
    mint: async (to: Address, amount: bigint) => {
      const h = await deployer.writeContract({ address: USDC, abi: mintAbi, functionName: "mint", args: [to, amount] });
      await client.waitForTransactionReceipt({ hash: h });
    },
    /** the owner, a supplier, the resolver or the executor acting with a plain wallet */
    send: async (from: Awaited<ReturnType<typeof wallet>>, vault: Address, action: VaultAction) => {
      const [call] = buildCalls({ vault, factory }, action);
      const h = await from.sendTransaction({ to: call!.to, data: call!.data });
      return client.waitForTransactionReceipt({ hash: h });
    },
    warp: async (seconds: number) => {
      await admin.increaseTime({ seconds });
      await admin.mine({ blocks: 1 });
    },
    stop: () => {
      child.kill("SIGKILL");
    },
  };
}
export type LocalChain = Awaited<ReturnType<typeof startLocalChain>>;
