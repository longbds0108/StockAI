import { z } from "zod";
import { AppError } from "@stockai/shared";
import { getDb } from "../db";
import { ARC_TESTNET_CHAIN_ID, circleWalletsConfigured } from "../env";
import { onChain } from "../chain/config";
import { hitRateLimit } from "../rate-limit";
import type { StoreAccess } from "../permissions/access";
import {
  computeModularAddress,
  issueLinkChallenge,
  normalizePublicKey,
  readUsdcBalance,
  recoveryOwners,
  verifyPasskeyProof,
} from "../circle/modular";
import { recordAudit } from "./audit";

export { ARC_TESTNET_USDC } from "../circle/modular";

export type OwnerWalletDto = {
  provider: "CIRCLE_MODULAR";
  address: string;
  chainId: number;
  accountType: "MSCA";
  credentialId: string;
  linkedAt: string;
};

const hex = z.string().regex(/^0x[0-9a-fA-F]*$/);
export const linkOwnerWalletSchema = z.object({
  credentialId: z.string().regex(/^[A-Za-z0-9_-]{16,1024}$/),
  publicKey: hex.max(132),
  /** The address Circle returned to the browser; must equal the one derived on the server. */
  address: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  nonce: z.string(),
  expiresAt: z.number().int(),
  signature: hex.max(260),
  webauthn: z.object({
    authenticatorData: hex.max(2048),
    clientDataJSON: z.string().max(4096),
    challengeIndex: z.number().int().nonnegative(),
    typeIndex: z.number().int().nonnegative(),
    userVerificationRequired: z.boolean(),
  }),
});
export type LinkOwnerWalletInput = z.infer<typeof linkOwnerWalletSchema>;

async function requireArcStore(access: StoreAccess) {
  const store = await getDb().store.findUnique({ where: { id: access.storeId }, select: { mode: true } });
  if (!store) throw new AppError("NOT_FOUND", "Store not found");
  if (store.mode !== "ARC_TESTNET") throw new AppError("ARC_ONLY", "Wallets exist only for Arc Testnet demo stores");
  if (!circleWalletsConfigured()) throw new AppError("FEATURE_DISABLED", "Circle wallets are not configured");
}

/** Step 1: a short-lived challenge the owner signs with the wallet's passkey. */
export async function startOwnerWalletLink(access: StoreAccess) {
  await requireArcStore(access);
  if (await hitRateLimit(`owner-wallet:${access.userId}`, 20, 10 * 60 * 1000)) throw new AppError("RATE_LIMITED", "Too many wallet requests");
  return issueLinkChallenge(access.userId, access.storeId);
}

/**
 * Step 2: check the passkey signature, derive the smart-account address from the passkey public key,
 * and remember it as this store's owner wallet. No transaction is sent.
 */
export async function linkOwnerWallet(access: StoreAccess, input: LinkOwnerWalletInput, requestId?: string): Promise<OwnerWalletDto> {
  await requireArcStore(access);
  const publicKey = normalizePublicKey(input.publicKey);
  verifyPasskeyProof(access.userId, access.storeId, { ...input, publicKey });

  const address = await computeModularAddress(input.credentialId, publicKey);
  if (address.toLowerCase() !== input.address.toLowerCase()) {
    throw new AppError("WALLET_ADDRESS_MISMATCH", "Circle address does not match the passkey");
  }

  const row = await getDb().$transaction(async (tx) => {
    const before = await tx.chainWalletRef.findUnique({ where: { storeId_role: { storeId: access.storeId, role: "OWNER" } } });
    if (before && before.address === address && before.credentialId === input.credentialId && before.userId === access.userId) return before;
    // the owner of a vault never changes: another wallet here would leave its money out of reach
    if (await tx.chainVault.findUnique({ where: { storeId: access.storeId }, select: { id: true } })) throw new AppError("VAULT_EXISTS", "This store's vault belongs to the wallet already linked");
    const data = {
      userId: access.userId,
      provider: "CIRCLE_MODULAR",
      providerWalletId: address,
      address,
      chainId: ARC_TESTNET_CHAIN_ID,
      accountType: "MSCA",
      credentialId: input.credentialId,
      publicKey,
      recoveryAddress: null,
      recoveryRegisteredAt: null,
      recoveryTestedAt: null,
    };
    const saved = await tx.chainWalletRef.upsert({
      where: { storeId_role: { storeId: access.storeId, role: "OWNER" } },
      create: { storeId: access.storeId, role: "OWNER", ...data },
      update: data,
    });
    await recordAudit(tx, {
      storeId: access.storeId,
      actorId: access.userId,
      action: before ? "wallet.relink" : "wallet.link",
      resource: "chain_wallet_ref",
      resourceId: saved.id,
      before: before ? { address: before.address, credentialId: before.credentialId } : undefined,
      after: { address: saved.address, credentialId: saved.credentialId, chainId: saved.chainId },
      requestId,
    });
    return saved;
  });
  return toDto(row);
}

/**
 * Records that the recovery key made from the 12 words is an owner of the wallet, as the chain says. The words stay
 * in the browser; only the public address arrives here (ADR-006 section 4.4).
 */
export async function confirmRecoveryKey(access: StoreAccess, input: { recoveryAddress: unknown }, requestId?: string) {
  const row = await requireWallet(access);
  const address = typeof input.recoveryAddress === "string" && /^0x[0-9a-fA-F]{40}$/.test(input.recoveryAddress) ? input.recoveryAddress.toLowerCase() : null;
  if (!address) throw new AppError("VALIDATION_FAILED", "The recovery address is missing", [{ path: "recoveryAddress", message: "Required" }]);
  const owners = await onChain((c) => recoveryOwners(c, row.address as `0x${string}`));
  if (!owners.addresses.includes(address)) throw new AppError("RECOVERY_REQUIRED", "The recovery key is not registered on the chain yet");
  await getDb().$transaction(async (tx) => {
    const same = row.recoveryAddress === address;
    await tx.chainWalletRef.update({ where: { id: row.id }, data: { recoveryAddress: address, recoveryRegisteredAt: same ? row.recoveryRegisteredAt : new Date(), ...(same ? {} : { recoveryTestedAt: null }) } });
    await recordAudit(tx, { storeId: access.storeId, actorId: access.userId, action: "wallet.recovery_registered", resource: "chain_wallet_ref", resourceId: row.id, after: { recoveryAddress: address }, requestId });
  });
}

/**
 * The drill: a second passkey, added with the recovery key, signs a fresh challenge, and the chain lists it as an
 * owner. That proves the words on paper really give the wallet back.
 */
export async function confirmRecoveryDrill(access: StoreAccess, input: Omit<LinkOwnerWalletInput, "address">, requestId?: string) {
  const row = await requireWallet(access);
  if (!row.recoveryAddress) throw new AppError("RECOVERY_REQUIRED", "Register the recovery key first");
  const publicKey = normalizePublicKey(input.publicKey);
  verifyPasskeyProof(access.userId, access.storeId, { ...input, publicKey });
  if (publicKey.toLowerCase() === row.publicKey.toLowerCase()) throw new AppError("PASSKEY_INVALID", "Use the new passkey, not the one the wallet was made with");
  const owners = await onChain((c) => recoveryOwners(c, row.address as `0x${string}`));
  if (!owners.addresses.includes(row.recoveryAddress)) throw new AppError("RECOVERY_REQUIRED", "The recovery key is not registered on the chain");
  if (!owners.passkeys.includes(publicKey)) throw new AppError("PASSKEY_INVALID", "The new passkey is not an owner of this wallet yet");
  await getDb().$transaction(async (tx) => {
    await tx.chainWalletRef.update({ where: { id: row.id }, data: { recoveryTestedAt: new Date() } });
    await recordAudit(tx, { storeId: access.storeId, actorId: access.userId, action: "wallet.recovery_tested", resource: "chain_wallet_ref", resourceId: row.id, after: { credentialId: input.credentialId }, requestId });
  });
}

async function requireWallet(access: StoreAccess) {
  await requireArcStore(access);
  const row = await getDb().chainWalletRef.findUnique({ where: { storeId_role: { storeId: access.storeId, role: "OWNER" } } });
  if (!row) throw new AppError("NOT_FOUND", "Create the owner wallet first");
  return row;
}

export async function getOwnerWallet(access: StoreAccess): Promise<OwnerWalletDto | null> {
  const row = await getDb().chainWalletRef.findUnique({ where: { storeId_role: { storeId: access.storeId, role: "OWNER" } } });
  return row ? toDto(row) : null;
}

/** Test USDC balance read from Arc Testnet (read-only RPC call). */
export async function getOwnerWalletUsdc(wallet: OwnerWalletDto): Promise<string> {
  return readUsdcBalance(wallet.address as `0x${string}`);
}

const toDto = (r: { address: string; chainId: number; credentialId: string; createdAt: Date }): OwnerWalletDto => ({
  provider: "CIRCLE_MODULAR",
  address: r.address,
  chainId: r.chainId,
  accountType: "MSCA",
  credentialId: r.credentialId,
  linkedAt: r.createdAt.toISOString(),
});
