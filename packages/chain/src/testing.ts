/**
 * A chain on this computer for tests: Anvil with Arc Testnet's id, a mock USDC at the real address, and stand-ins for
 * the owner's smart wallet and the entry point. Nothing here ever reaches Arc Testnet. Not imported by application code.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createTestClient, createWalletClient, encodeFunctionData, http, parseAbi, zeroAddress, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { buildCalls, type VaultAction } from "./calls";
import { chainClient } from "./client";
import { arcTestnet, CEILINGS, CHAIN_ID, ENTRY_POINT, USDC } from "./constants";
import { factoryAbi } from "./abi";

const out = fileURLToPath(new URL("../../../contracts/out/", import.meta.url));
const artifact = (file: string, name: string) => JSON.parse(readFileSync(join(out, file, `${name}.json`), "utf8")) as { bytecode: { object: Hex }; deployedBytecode: { object: Hex } };
const anvilPath = () => [process.env.ANVIL_BIN, join(homedir(), ".foundry/bin/anvil")].find((p) => p && existsSync(p)) ?? "anvil";
/** The local chain needs Foundry and the built contracts (pnpm --filter @stockai/contracts build). */
export const localChainReady = () => existsSync(join(out, "LocalAccount.sol/LocalEntryPoint.json")) && (anvilPath() !== "anvil" || process.env.ANVIL_ON_PATH === "1");

/** where Circle keeps the owners of its smart wallets */
const OWNER_PLUGIN = "0x0000000C984AFf541D6cE86Bb697e68ec57873C8";
const pluginAbi = parseAbi(["function addOwner(address account, address addr, uint256 x, uint256 y)"]);
const mintAbi = parseAbi(["function mint(address to, uint256 amount)"]);
const entryAbi = parseAbi(["struct Call { address to; bytes data; }", "function handle(address account, Call[] calls, bytes32 userOpHash)"]);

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
  await admin.setCode({ address: ENTRY_POINT, bytecode: artifact("LocalAccount.sol", "LocalEntryPoint").deployedBytecode.object });

  await admin.setCode({ address: OWNER_PLUGIN, bytecode: artifact("LocalAccount.sol", "LocalOwnerPlugin").deployedBytecode.object });

  /** a plain wallet with gas; its key exists only in this process */
  const wallet = async (key: Hex = generatePrivateKey()) => {
    const account = privateKeyToAccount(key);
    await admin.setBalance({ address: account.address, value: 10n ** 20n });
    return createWalletClient({ account, chain: arcTestnet, transport: http(rpcUrl) });
  };
  const deployer = await wallet(deployerKey);
  const hash = await deployer.deployContract({ abi: factoryAbi, bytecode: artifact("MerchantVaultFactory.sol", "MerchantVaultFactory").bytecode.object, args: [USDC, CEILINGS] });
  const factory = (await client.waitForTransactionReceipt({ hash })).contractAddress!;

  return {
    rpcUrl, client, admin, factory, wallet,
    /** puts the stand-in smart wallet at an address, so that address can act as a vault's owner */
    makeOwner: async (address: Address) => admin.setCode({ address, bytecode: artifact("LocalAccount.sol", "LocalAccount").deployedBytecode.object }),
    /** adds a passkey (x and y as 0x + 128 hex) or a plain address as an owner of a smart wallet */
    addWalletOwner: async (account: Address, owner: { address: Address } | { publicKey: Hex }) => {
      const [addr, x, y] = "address" in owner ? [owner.address, 0n, 0n] : [zeroAddress, BigInt(`0x${owner.publicKey.slice(2, 66)}`), BigInt(`0x${owner.publicKey.slice(66)}`)];
      const h = await deployer.writeContract({ address: OWNER_PLUGIN, abi: pluginAbi, functionName: "addOwner", args: [account, addr, x, y] });
      await client.waitForTransactionReceipt({ hash: h });
    },
    mint: async (to: Address, amount: bigint) => {
      const h = await deployer.writeContract({ address: USDC, abi: mintAbi, functionName: "mint", args: [to, amount] });
      await client.waitForTransactionReceipt({ hash: h });
    },
    /** what Circle's bundler does with a signed operation of the owner; returns the operation's hash */
    ownerSends: async (owner: Address, calls: readonly { to: string; data: string }[], userOpHash: Hex = `0x${randomBytes(32).toString("hex")}`) => {
      // the inner failure is swallowed, as in the real entry point, so gas cannot be estimated: give plenty
      const h = await deployer.sendTransaction({ to: ENTRY_POINT, gas: 12_000_000n, data: encodeFunctionData({ abi: entryAbi, functionName: "handle", args: [owner, calls.map((c) => ({ to: c.to as Address, data: c.data as Hex })), userOpHash] }) });
      await client.waitForTransactionReceipt({ hash: h });
      return { userOpHash, txHash: h };
    },
    /** a supplier, the resolver or the executor acting with a plain wallet */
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
