import { randomBytes } from "node:crypto";
import { CHAIN_ID, ENTRY_POINT, USDC } from "@stockai/chain";
import { AppError } from "@stockai/shared";
import { getAddress, recoverMessageAddress, zeroAddress, type Hex } from "viem";
import { requireChainConfig } from "../chain/config";
import { getDb } from "../db";
import { getEnv } from "../env";
import { hasPermission, isUuid, type StoreAccess } from "../permissions/access";
import { hashLinkToken, newLinkToken } from "../procurement/links";
import { makeI18n } from "../../i18n/texts";
import { recordAudit } from "./audit";
import { supplierRegion } from "./supplier-links";

/**
 * How a supplier proves the address that gets paid (ADR-006 section 7): a separate one-time link, and a signature
 * from that wallet. The signature is free and allows nothing. It proves control of the address, not who the person
 * is; that is why the owner still confirms the address by phone before the vault allows it.
 */
const LIFE_MS = 30 * 60 * 1000;

export async function createWalletRequest(access: StoreAccess, supplierId: string, requestId?: string) {
  if (!hasPermission(access, "supplier.verifyPayout")) throw new AppError("FORBIDDEN", "You do not have permission for this action");
  requireChainConfig();
  if (!isUuid(supplierId)) throw new AppError("NOT_FOUND", "Supplier not found");
  const token = newLinkToken();
  const expiresAt = new Date(Date.now() + LIFE_MS);
  const who = await getDb().$transaction(async (tx) => {
    const supplier = await tx.supplier.findFirst({ where: { id: supplierId, storeId: access.storeId }, include: { store: true } });
    if (!supplier) throw new AppError("NOT_FOUND", "Supplier not found");
    if (supplier.store.mode !== "ARC_TESTNET") throw new AppError("ARC_ONLY", "This exists only for Arc Testnet stores");
    if (supplier.status !== "ACTIVE") throw new AppError("VALIDATION_FAILED", "The supplier is inactive");
    await tx.supplierWalletRequest.updateMany({ where: { storeId: access.storeId, supplierId, usedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
    const row = await tx.supplierWalletRequest.create({ data: { storeId: access.storeId, supplierId, tokenHash: hashLinkToken(token), nonce: randomBytes(32).toString("hex"), expiresAt, createdBy: access.userId } });
    await recordAudit(tx, { storeId: access.storeId, actorId: access.userId, action: "supplier_wallet.request", resource: "supplier", resourceId: supplierId, after: { requestId: row.id, expiresAt: expiresAt.toISOString() }, requestId });
    return supplier;
  });
  const url = `${new URL(getEnv().APP_URL).origin}/supplier/wallet#${token}`;
  const { t, fmt } = makeI18n(supplierRegion(who.store, who));
  return { url, text: t("supplierMessage.wallet", { supplier: who.name, store: who.store.name, url, at: fmt.dateTime(expiresAt) }), expiresAt: expiresAt.toISOString() };
}

async function findRequest(token: unknown) {
  const row = typeof token === "string" && /^[A-Za-z0-9_-]{30,80}$/.test(token)
    ? await getDb().supplierWalletRequest.findUnique({ where: { tokenHash: hashLinkToken(token) }, include: { store: { select: { name: true, locale: true } }, supplier: { select: { name: true, language: true } } } })
    : null;
  if (!row) throw new AppError("LINK_INVALID", "This link is not valid");
  if (row.revokedAt || row.usedAt) throw new AppError("LINK_REVOKED", "This link was already used or replaced");
  if (row.expiresAt.getTime() <= Date.now()) throw new AppError("LINK_EXPIRED", "This link has expired");
  return row;
}
type Row = Awaited<ReturnType<typeof findRequest>>;

/** The exact text the wallet shows and signs. Always English: the server must rebuild it letter by letter. */
export const walletMessage = (r: { nonce: string; expiresAt: Date; store: { name: string }; supplier: { name: string } }, address: string) =>
  [
    "StockAI: confirm the wallet that receives test USDC",
    "",
    `Store: ${r.store.name.replace(/\s+/g, " ")}`,
    `Supplier: ${r.supplier.name.replace(/\s+/g, " ")}`,
    `Wallet: ${getAddress(address)}`,
    `Network: Arc Testnet (${CHAIN_ID})`,
    `Number: ${r.nonce}`,
    `Valid until: ${r.expiresAt.toISOString()}`,
    "",
    "Signing is free. It sends no transaction and gives no permission to move money.",
  ].join("\n");

function parseAddress(v: unknown) {
  if (typeof v !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(v)) throw new AppError("VALIDATION_FAILED", "The wallet address is missing", [{ path: "address", message: "Required" }]);
  return getAddress(v.toLowerCase());
}

/** What the supplier sees; with an address, also the text to sign. */
export async function viewWalletRequest(input: { token: unknown; address?: unknown }) {
  const r = await findRequest(input.token);
  const address = input.address === undefined ? null : parseAddress(input.address);
  // said before anyone signs. The other refusals wait for the signature: a link must not tell whose address is whose
  if (address && isReserved(address)) throw roleTaken();
  return { storeName: r.store.name, supplierName: r.supplier.name, language: r.supplier.language ?? r.store.locale, expiresAt: r.expiresAt.toISOString(), message: address && walletMessage(r, address) };
}

export async function proveWallet(input: { token: unknown; address: unknown; signature: unknown }, requestId?: string) {
  const r = await findRequest(input.token);
  const address = parseAddress(input.address);
  if (typeof input.signature !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(input.signature)) throw new AppError("SIGNATURE_INVALID", "This wallet type is not supported. Use an ordinary wallet.");
  const message = walletMessage(r, address);
  const signer = await recoverMessageAddress({ message, signature: input.signature as Hex }).catch(() => null);
  if (signer !== address) throw new AppError("SIGNATURE_INVALID", "The signature does not belong to this address");
  await assertPayable(r, address);
  await getDb().$transaction(async (tx) => {
    const { count } = await tx.supplierWalletRequest.updateMany({ where: { id: r.id, usedAt: null, revokedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } });
    if (count !== 1) throw new AppError("LINK_REVOKED", "This link was already used or replaced");
    const proof = { status: "VERIFIED", verificationMethod: "SIGNED_CHALLENGE", verifiedAt: new Date(), verifiedBy: null, signedMessage: message, signature: input.signature as string };
    const key = { storeId: r.storeId, supplierId: r.supplierId, address: address.toLowerCase() };
    const row = await tx.supplierWallet.upsert({ where: { storeId_supplierId_address: key }, create: { ...key, ...proof }, update: proof });
    await recordAudit(tx, { storeId: r.storeId, actorId: null, action: "supplier_wallet.proved", resource: "supplier_wallet", resourceId: row.id, after: { supplierId: r.supplierId, address: key.address }, requestId });
  });
  return { address, supplierName: r.supplier.name };
}

const roleTaken = () => new AppError("WALLET_ROLE_TAKEN", "This address already has another role in StockAI. Use the supplier's own wallet.");
/** The public addresses of StockAI itself; the resolver decides disputes and so can never be a side of one. */
function isReserved(address: string) {
  const c = requireChainConfig();
  return [c.factory, c.executor, c.resolver, USDC, ENTRY_POINT, zeroAddress].some((x) => x.toLowerCase() === address.toLowerCase());
}

/** Addresses that must never be paid as a supplier. */
async function assertPayable(r: Row, address: string) {
  const db = getDb();
  const a = address.toLowerCase();
  const [wallet, earlier, vault, other] = await Promise.all([
    db.ownerWallet.findFirst({ where: { address: a }, select: { id: true } }),
    db.chainWalletRef.findFirst({ where: { address: { equals: a, mode: "insensitive" } }, select: { id: true } }),
    db.chainVault.findFirst({ where: { OR: [{ address: a }, { executor: a }, { resolver: a }, { factory: a }] }, select: { id: true } }),
    db.supplierWallet.findFirst({ where: { storeId: r.storeId, address: a, supplierId: { not: r.supplierId } }, select: { id: true } }),
  ]);
  if (wallet || earlier || vault || other || isReserved(a)) throw roleTaken();
}
