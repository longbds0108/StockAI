import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { toCircleSmartAccount } from "@circle-fin/modular-wallets-core";
import { createPublicClient, custom, decodeEventLog, decodeFunctionData, hexToBigInt, numberToHex, parseAbi, type Address, type Hex } from "viem";
import { getUserOperationHash, toWebAuthnAccount } from "viem/account-abstraction";
import { arcTestnet, ENTRY_POINT } from "@stockai/chain/constants";
import { startLocalChain } from "@stockai/chain/testing";
import { CHAIN_PORT, CIRCLE_PORT, DEPLOYER, EXECUTOR, FACTORY, RESOLVER, SUPPLIER } from "./keys";

/**
 * SIMULATION for browser tests: a chain on this computer, plus an answer to the calls Circle's wallet SDK makes
 * (passkey service, bundler, gas sponsor). The page runs the real SDK and a real WebAuthn passkey; only Circle's
 * servers and Arc Testnet are replaced. Nothing here is evidence of a payment on Arc Testnet.
 */
const RP_ID = "localhost";
const accountAbi = parseAbi([
  "function execute(address target, uint256 value, bytes data) payable returns (bytes)",
  "struct Call { address target; uint256 value; bytes data; }",
  "function executeBatch(Call[] calls) payable returns (bytes[])",
  "struct Key { uint256 x; uint256 y; }",
  "function addOwners(address[] ownersToAdd, uint256[] weightsToAdd, Key[] publicKeyOwnersToAdd, uint256[] publicKeyWeightsToAdd, uint256 newThresholdWeight)",
]);
const eventAbi = parseAbi(["event UserOperationEvent(bytes32 indexed userOpHash, address indexed sender, address indexed paymaster, uint256 nonce, bool success, uint256 actualGasCost, uint256 actualGasUsed)"]);

const chain = await startLocalChain(CHAIN_PORT, DEPLOYER.key);
if (chain.factory.toLowerCase() !== FACTORY.toLowerCase()) throw new Error("the factory is not where the tests expect it");
for (const w of [EXECUTOR, RESOLVER, SUPPLIER]) await chain.wallet(w.key);

const passkeys = new Map<string, string>();
const firstKey = new Map<string, Hex>();
const nonces = new Map<string, bigint>();
const receipts = new Map<Hex, Hex>();
const b64 = () => randomBytes(32).toString("base64url");
const key = (x: string | bigint, y: string | bigint): Hex => `0x${BigInt(x).toString(16).padStart(64, "0")}${BigInt(y).toString(16).padStart(64, "0")}`;
const raw = (method: string, params: unknown) => chain.client.request({ method, params } as never) as Promise<unknown>;

/** the address the SDK derives for a passkey when it is offline */
async function walletFor(publicKey: Hex): Promise<Address> {
  const offline = createPublicClient({ chain: arcTestnet, transport: custom({ request: async () => { throw new Error("offline"); } }) });
  return (await toCircleSmartAccount({ client: offline, owner: toWebAuthnAccount({ credential: { id: "x", publicKey } }) })).getAddress();
}

type Op = Record<string, Hex> & { sender: Address; callData: Hex; nonce: Hex; signature: Hex };
async function sendUserOperation(op: Op): Promise<Hex> {
  if (!op.signature || op.signature.length < 132) throw new Error("the operation is not signed");
  const big = (k: string) => (op[k] === undefined ? undefined : hexToBigInt(op[k]!));
  const hash = getUserOperationHash({
    chainId: arcTestnet.id, entryPointAddress: ENTRY_POINT, entryPointVersion: "0.7",
    userOperation: {
      ...op, nonce: big("nonce")!, callGasLimit: big("callGasLimit")!, verificationGasLimit: big("verificationGasLimit")!, preVerificationGas: big("preVerificationGas")!, maxFeePerGas: big("maxFeePerGas")!,
      maxPriorityFeePerGas: big("maxPriorityFeePerGas")!, paymasterVerificationGasLimit: big("paymasterVerificationGasLimit"), paymasterPostOpGasLimit: big("paymasterPostOpGasLimit"),
    } as never,
  });
  const sender = op.sender.toLowerCase();
  // as with the real wallet, the first operation is what creates it on the chain
  if (!(await chain.client.getCode({ address: op.sender }))) {
    await chain.makeOwner(op.sender);
    await chain.addWalletOwner(op.sender, { publicKey: firstKey.get(sender)! });
  }
  const call = decodeFunctionData({ abi: accountAbi, data: op.callData });
  let calls: { to: string; data: string }[] = [];
  if (call.functionName === "execute") calls = [{ to: call.args[0], data: call.args[2] }];
  else if (call.functionName === "executeBatch") calls = call.args[0].map((c) => ({ to: c.target, data: c.data }));
  else {
    for (const address of call.args[0]) await chain.addWalletOwner(op.sender, { address });
    for (const k of call.args[2]) await chain.addWalletOwner(op.sender, { publicKey: key(k.x, k.y) });
  }
  nonces.set(sender, (nonces.get(sender) ?? 0n) + 1n);
  receipts.set(hash, (await chain.ownerSends(op.sender, calls, hash)).txHash);
  return hash;
}

async function userOperationReceipt(hash: Hex) {
  const txHash = receipts.get(hash);
  if (!txHash) return null;
  const receipt = (await raw("eth_getTransactionReceipt", [txHash])) as { logs: { address: string; topics: [Hex, ...Hex[]]; data: Hex }[] };
  for (const l of receipt.logs) {
    if (l.address.toLowerCase() !== ENTRY_POINT.toLowerCase()) continue;
    const { args } = decodeEventLog({ abi: eventAbi, topics: l.topics, data: l.data });
    return { userOpHash: hash, entryPoint: ENTRY_POINT, sender: args.sender, nonce: numberToHex(args.nonce), success: args.success, actualGasCost: "0x1", actualGasUsed: "0x1", logs: receipt.logs, receipt };
  }
  return null;
}

async function circle(method: string, params: never[]): Promise<unknown> {
  const [a] = params as unknown[];
  switch (method) {
    case "rp_getRegistrationOptions":
      return {
        challenge: b64(), rp: { id: RP_ID, name: "StockAI (local test)" }, user: { id: b64(), name: a, displayName: a }, pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "required" }, attestation: "none", timeout: 60_000,
      };
    case "rp_getRegistrationVerification": {
      const c = (a as { credential?: never }).credential ?? (a as { id: string; response: { publicKey: string } });
      passkeys.set((c as { id: string }).id, (c as { response: { publicKey: string } }).response.publicKey);
      return { verified: true };
    }
    case "rp_getLoginOptions":
      return { challenge: b64(), rpId: RP_ID, userVerification: "required", timeout: 60_000, allowCredentials: a ? [{ id: a, type: "public-key" }] : [] };
    case "rp_getLoginVerification":
      return { publicKey: passkeys.get((a as { id: string }).id) ?? null };
    case "circle_getAddress": {
      const o = (a as { scaConfiguration: { initialOwnershipConfiguration: { weightedMultisig: { webauthnOwners?: { publicKeyX: string; publicKeyY: string }[] } } } }).scaConfiguration.initialOwnershipConfiguration.weightedMultisig.webauthnOwners?.[0];
      // opened with the recovery words: the page already knows the address, this answer is not used
      if (!o) return { address: DEPLOYER.address };
      const k = key(o.publicKeyX, o.publicKeyY);
      const address = await walletFor(k);
      firstKey.set(address.toLowerCase(), k);
      return { address };
    }
    case "circle_createAddressMapping":
      return [];
    case "circle_getUserOperationGasPrice": {
      const p = { maxFeePerGas: "2000000000", maxPriorityFeePerGas: "1000000000" };
      return { low: p, medium: p, high: p, deployed: "100000", notDeployed: "600000" };
    }
    case "pm_getPaymasterStubData":
    case "pm_getPaymasterData":
      return { paymaster: DEPLOYER.address, paymasterData: "0x", paymasterVerificationGasLimit: "0x186a0", paymasterPostOpGasLimit: "0x186a0" };
    case "eth_estimateUserOperationGas":
      return { callGasLimit: "0x7a120", verificationGasLimit: "0x7a120", preVerificationGas: "0xc350", paymasterVerificationGasLimit: "0x186a0", paymasterPostOpGasLimit: "0x186a0" };
    case "eth_sendUserOperation":
      return sendUserOperation(a as Op);
    case "eth_getUserOperationReceipt":
      return userOperationReceipt(a as Hex);
    case "eth_call": {
      const c = a as { to?: string; data?: Hex };
      // getNonce(address,uint192) of the entry point
      if (c.to?.toLowerCase() === ENTRY_POINT.toLowerCase() && c.data?.startsWith("0x35567e1a")) return numberToHex(nonces.get(`0x${c.data.slice(34, 74)}`) ?? 0n, { size: 32 });
      return raw(method, params);
    }
    case "eth_chainId":
    case "eth_getCode":
    case "eth_blockNumber":
    case "eth_getBlockByNumber":
    case "eth_gasPrice":
    case "eth_maxPriorityFeePerGas":
      return raw(method, params);
    default:
      throw new Error(`not simulated: ${method}`);
  }
}

createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", async () => {
    const send = (status: number, value: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
    if (req.url === "/health") return send(200, { ok: true, simulation: true, factory: chain.factory });
    const m = JSON.parse(body || "{}") as { id?: unknown; method: string; params: never[]; to: Address; amount: string };
    try {
      // the faucet of the simulation
      if (req.url === "/test/mint") return send(200, { ok: await chain.mint(m.to, BigInt(m.amount)).then(() => true) });
      send(200, { jsonrpc: "2.0", id: m.id, result: await circle(m.method, m.params ?? []) });
    } catch (e) {
      console.error(`[simulation] ${m.method ?? req.url}:`, (e as Error).message);
      send(200, { jsonrpc: "2.0", id: m.id, error: { code: -32000, message: (e as Error).message } });
    }
  });
}).listen(CIRCLE_PORT, "127.0.0.1");
for (const s of ["SIGTERM", "SIGINT"] as const) process.on(s, () => { chain.stop(); process.exit(0); });
process.on("exit", () => chain.stop());
