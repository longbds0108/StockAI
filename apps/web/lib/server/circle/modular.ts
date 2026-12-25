import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { toCircleSmartAccount } from "@circle-fin/modular-wallets-core";
import { PublicKey, Signature, WebAuthnP256 } from "ox";
import { createPublicClient, custom, erc20Abi, formatUnits, getAddress, http, keccak256, parseAbi, toHex, zeroAddress, type Hex } from "viem";
import { toWebAuthnAccount } from "viem/account-abstraction";
import { arcTestnet } from "viem/chains";
import type { ChainClient } from "@stockai/chain";
import { AppError } from "@stockai/shared";
import { ARC_TESTNET_CHAIN_ID, getEnv } from "../env";

/**
 * Circle Modular Wallets (MSCA, passkey signer) on Arc Testnet, server side.
 *
 * The browser creates the passkey and registers the wallet with Circle. The server never trusts the
 * address it is sent: it recomputes the counterfactual address from the passkey public key (the same
 * CREATE2 derivation the SDK uses, salt 0) and checks a fresh WebAuthn signature from that passkey.
 */

export const ARC_TESTNET_USDC = "0x3600000000000000000000000000000000000000" as const;
/** docs.arc.io/arc/references/rpc-endpoints. The default inside viem (rpc.testnet.arc.network) no longer answers. */
export const ARC_TESTNET_RPC = "https://rpc.testnet.arc.io";
const USDC_DECIMALS = 6; // ERC-20 interface; the native gas balance uses 18 and is never mixed in
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

/** Accepts a 64-byte (x||y) or 65-byte (0x04-prefixed) P-256 public key; returns 0x + 128 lowercase hex. */
export function normalizePublicKey(hex: string): Hex {
  if (!/^0x([0-9a-fA-F]{128}|04[0-9a-fA-F]{128})$/.test(hex)) throw new AppError("VALIDATION_FAILED", "Invalid passkey public key");
  try {
    const pk = PublicKey.fromHex(hex as Hex);
    return PublicKey.toHex(pk, { includePrefix: false }).toLowerCase() as Hex;
  } catch {
    throw new AppError("VALIDATION_FAILED", "Invalid passkey public key");
  }
}

/** The smart-account address Circle's SDK derives for a passkey owner. Makes no network call. */
export async function computeModularAddress(credentialId: string, publicKey: Hex): Promise<`0x${string}`> {
  const offline = createPublicClient({
    chain: arcTestnet,
    transport: custom({
      request: async () => {
        throw new Error("offline: address derivation must not use the network");
      },
    }),
  });
  const owner = toWebAuthnAccount({ credential: { id: credentialId, publicKey } });
  const account = await toCircleSmartAccount({ client: offline, owner });
  return getAddress(await account.getAddress());
}

/* ---------- link challenge (stateless, HMAC-bound to user + store + expiry) ---------- */

function challengeFor(userId: string, storeId: string, nonce: string, expiresAt: number): Hex {
  const mac = createHmac("sha256", getEnv().AUTH_SECRET).update(`owner-wallet-link|${userId}|${storeId}|${nonce}|${expiresAt}`).digest();
  return keccak256(toHex(mac));
}

export function issueLinkChallenge(userId: string, storeId: string) {
  const nonce = randomBytes(16).toString("hex");
  const expiresAt = Date.now() + CHALLENGE_TTL_MS;
  return { nonce, expiresAt, challenge: challengeFor(userId, storeId, nonce, expiresAt) };
}

export type PasskeyProof = {
  credentialId: string;
  publicKey: Hex;
  nonce: string;
  expiresAt: number;
  signature: string;
  webauthn: { authenticatorData: string; clientDataJSON: string; challengeIndex: number; typeIndex: number; userVerificationRequired: boolean };
};

/** Throws unless `proof` is a fresh signature, by this passkey, over the challenge issued to this user and store. */
export function verifyPasskeyProof(userId: string, storeId: string, proof: PasskeyProof) {
  if (!/^[0-9a-f]{32}$/.test(proof.nonce) || !Number.isSafeInteger(proof.expiresAt)) throw new AppError("VALIDATION_FAILED", "Invalid challenge");
  if (proof.expiresAt < Date.now() || proof.expiresAt > Date.now() + CHALLENGE_TTL_MS) throw new AppError("PASSKEY_INVALID", "Challenge expired");
  const expected = challengeFor(userId, storeId, proof.nonce, proof.expiresAt);

  // The challenge inside clientDataJSON must be ours (ox checks it too; this keeps the comparison constant-time).
  let client: { challenge?: string; type?: string };
  try {
    client = JSON.parse(proof.webauthn.clientDataJSON);
  } catch {
    throw new AppError("PASSKEY_INVALID", "Malformed client data");
  }
  const sent = Buffer.from(client.challenge ?? "", "base64url");
  const want = Buffer.from(expected.slice(2), "hex");
  if (client.type !== "webauthn.get" || sent.length !== want.length || !timingSafeEqual(sent, want)) {
    throw new AppError("PASSKEY_INVALID", "Challenge mismatch");
  }

  const app = new URL(getEnv().APP_URL);
  let ok = false;
  try {
    ok = WebAuthnP256.verify({
      challenge: expected,
      publicKey: PublicKey.fromHex(proof.publicKey),
      signature: Signature.fromHex(proof.signature as Hex),
      metadata: { ...proof.webauthn, authenticatorData: proof.webauthn.authenticatorData as Hex },
      origin: app.origin,
      rpId: app.hostname,
    });
  } catch {
    ok = false;
  }
  if (!ok) throw new AppError("PASSKEY_INVALID", "Passkey signature did not verify");
}

/* ---------- recovery (read-only RPC) ---------- */

/** Circle's owner plugin, as in the installed SDK. Its view was checked against real wallets on Arc Testnet. */
export const OWNER_PLUGIN = "0x0000000C984AFf541D6cE86Bb697e68ec57873C8" as const;
const ownerPluginAbi = parseAbi([
  "struct OwnerData { uint256 weight; uint8 credType; address addr; uint256 publicKeyX; uint256 publicKeyY; }",
  "struct OwnershipMetadata { uint256 numOwners; uint256 thresholdWeight; uint256 totalWeight; }",
  "function ownershipInfoOf(address account) view returns (bytes30[] ids, OwnerData[] owners, OwnershipMetadata meta)",
]);

/** Who can act for a smart wallet right now: plain keys (the recovery key) and passkeys. Empty before its first operation. */
export async function recoveryOwners(client: ChainClient, wallet: `0x${string}`): Promise<{ addresses: string[]; passkeys: Hex[] }> {
  if (!(await client.getCode({ address: wallet }))) return { addresses: [], passkeys: [] };
  const [, owners, meta] = await client.readContract({ address: OWNER_PLUGIN, abi: ownerPluginAbi, functionName: "ownershipInfoOf", args: [wallet] });
  // a key that cannot reach the threshold alone cannot recover anything
  const strong = owners.filter((o) => o.weight >= meta.thresholdWeight);
  const hex = (v: bigint) => v.toString(16).padStart(64, "0");
  return {
    addresses: strong.filter((o) => o.addr !== zeroAddress).map((o) => o.addr.toLowerCase()),
    passkeys: strong.filter((o) => o.addr === zeroAddress).map((o): Hex => `0x${hex(o.publicKeyX)}${hex(o.publicKeyY)}`),
  };
}

/* ---------- balances (read-only RPC) ---------- */

let rpcChecked: string | null = null;

/** Test USDC (ERC-20, 6 decimals) held by `address` on Arc Testnet, as a decimal string. */
export async function readUsdcBalance(address: `0x${string}`): Promise<string> {
  const url = getEnv().ARC_RPC_URL || ARC_TESTNET_RPC;
  const client = createPublicClient({ chain: arcTestnet, transport: http(url, { timeout: 10_000, retryCount: 1 }) });
  try {
    if (rpcChecked !== url) {
      // refuse to read from an RPC that is not Arc Testnet
      if ((await client.getChainId()) !== ARC_TESTNET_CHAIN_ID) throw new AppError("UPSTREAM_UNAVAILABLE", "RPC is not Arc Testnet");
      rpcChecked = url;
    }
    const raw = await client.readContract({ address: ARC_TESTNET_USDC, abi: erc20Abi, functionName: "balanceOf", args: [address] });
    return formatUnits(raw, USDC_DECIMALS);
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError("UPSTREAM_UNAVAILABLE", "Arc Testnet RPC did not respond");
  }
}

/** Tests only. */
export const resetRpcCheckForTests = () => {
  rpcChecked = null;
};
