import { z } from "zod";
import { AppError } from "@stockai/shared";
import { getDb } from "../db";
import { ARC_TESTNET_CHAIN_ID, circleWalletsConfigured } from "../env";
import { hitRateLimit } from "../rate-limit";
import type { StoreAccess } from "../permissions/access";
import {
  computeModularAddress,
  issueLinkChallenge,
  normalizePublicKey,
  readUsdcBalance,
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
    const data = {
      userId: access.userId,
      provider: "CIRCLE_MODULAR",
      providerWalletId: address,
      address,
      chainId: ARC_TESTNET_CHAIN_ID,
      accountType: "MSCA",
      credentialId: input.credentialId,
      publicKey,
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
