import { randomUUID } from "node:crypto";
import { CHAIN_ID } from "@stockai/chain";
import { AppError } from "@stockai/shared";
import { z } from "zod";
import { findWallet, requestWallet, sendCode } from "../circle/user-wallets";
import { getDb } from "../db";
import { circleWalletsConfigured } from "../env";
import type { StoreAccess } from "../permissions/access";
import { hitRateLimit } from "../rate-limit";
import { ownerWalletRecord } from "../store-records";
import { recordAudit } from "./audit";

/**
 * The store owner's wallet on Arc Testnet (ADR-009): a Circle wallet opened with a code sent to the owner's email.
 * StockAI remembers which wallet it is. It holds no key, and no code or token of the owner is stored.
 */
export type OwnerWalletDto = { provider: "CIRCLE_USER_CONTROLLED"; address: string; chainId: number; accountType: "EOA"; linkedAt: string };

async function requireArcStore(access: StoreAccess) {
  const store = await getDb().store.findUnique({ where: { id: access.storeId }, select: { mode: true } });
  if (!store) throw new AppError("NOT_FOUND", "Store not found");
  if (store.mode !== "ARC_TESTNET") throw new AppError("ARC_ONLY", "Wallets exist only for Arc Testnet demo stores");
  if (!circleWalletsConfigured()) throw new AppError("FEATURE_DISABLED", "Circle wallets are not configured");
}

export const walletCodeSchema = z.object({ deviceId: z.string().regex(/^[A-Za-z0-9_-]{8,128}$/) });
/** Step 1: Circle sends a code to the email the owner is signed in with. The request cannot name another address. */
export async function sendWalletCode(access: StoreAccess, input: z.infer<typeof walletCodeSchema>) {
  await requireArcStore(access);
  if (await hitRateLimit(`wallet-code:${access.userId}`, 10, 10 * 60 * 1000)) throw new AppError("RATE_LIMITED", "Too many codes");
  const { email } = await getDb().user.findUniqueOrThrow({ where: { id: access.userId }, select: { email: true } });
  if (!email) throw new AppError("WALLET_EMAIL_FAILED", "This account has no email address");
  return { email, ...(await sendCode(email.trim().toLowerCase(), input.deviceId, randomUUID())) };
}

const TOKEN_HEADER = "x-circle-user-token";
/** The owner's short-lived Circle token. It travels in a header, so it is in no stored request and no stored answer. */
export function walletToken(req: Request): string | null {
  const v = req.headers.get(TOKEN_HEADER);
  return v && v.length <= 8_192 && /^[\x21-\x7e]+$/.test(v) ? v : null;
}

export type ConnectResult = { status: "READY"; wallet: OwnerWalletDto } | { status: "CONFIRM"; challengeId: string } | { status: "WAIT" };
/**
 * Step 2: with the owner's token, finds the wallet and remembers it as this store's owner wallet. Without one, Circle
 * is asked for a new wallet, which the owner confirms once. `waiting`: that was confirmed, only look again.
 */
export async function connectOwnerWallet(access: StoreAccess, userToken: string | null, opts: { waiting: boolean }, requestId?: string): Promise<ConnectResult> {
  await requireArcStore(access);
  if (!userToken) throw new AppError("WALLET_SESSION_EXPIRED", "Open the wallet with a code first");
  if (await hitRateLimit(`owner-wallet:${access.userId}`, 60, 10 * 60 * 1000)) throw new AppError("RATE_LIMITED", "Too many wallet requests");
  const found = await findWallet(userToken);
  if (!found) return opts.waiting ? { status: "WAIT" } : { status: "CONFIRM", challengeId: await requestWallet(userToken, randomUUID()) };

  const row = await getDb().$transaction(async (tx) => {
    const before = await tx.ownerWallet.findUnique({ where: { storeId: access.storeId } });
    if (before && before.address === found.address && before.circleWalletId === found.id) return before;
    // the owner of a vault never changes: another wallet here would leave its money out of reach
    if (await tx.chainVault.findUnique({ where: { storeId: access.storeId }, select: { id: true } })) throw new AppError("WALLET_ADDRESS_MISMATCH", "This store's vault belongs to another wallet");
    const data = { userId: access.userId, circleWalletId: found.id, address: found.address, chainId: CHAIN_ID, accountType: "EOA" };
    const saved = await tx.ownerWallet.upsert({ where: { storeId: access.storeId }, create: { storeId: access.storeId, ...data }, update: data });
    await recordAudit(tx, {
      storeId: access.storeId, actorId: access.userId, action: before ? "wallet.relink" : "wallet.link", resource: "owner_wallet", resourceId: saved.id,
      before: before ? { address: before.address } : undefined, after: { address: saved.address, chainId: saved.chainId }, requestId,
    });
    return saved;
  });
  return { status: "READY", wallet: toDto(row) };
}

export async function getOwnerWallet(access: StoreAccess): Promise<OwnerWalletDto | null> {
  const row = await ownerWalletRecord(access.storeId);
  return row ? toDto(row) : null;
}

const toDto = (r: { address: string; chainId: number; createdAt: Date }): OwnerWalletDto => ({
  provider: "CIRCLE_USER_CONTROLLED", address: r.address, chainId: r.chainId, accountType: "EOA", linkedAt: r.createdAt.toISOString(),
});
