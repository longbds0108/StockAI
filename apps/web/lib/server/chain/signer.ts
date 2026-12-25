import type { OwnerSigner } from "../../client/owner-wallet";
import { getDb } from "../db";
import { circleWalletsConfigured, getEnv } from "../env";
import { hasPermission, type StoreAccess } from "../permissions/access";
import { chainConfig } from "./config";

/** What the browser needs to ask the owner's passkey for a signature. Null when this person or this server cannot. */
export async function ownerSigner(access: StoreAccess): Promise<OwnerSigner | null> {
  if (!hasPermission(access, "treasury.manage") || !circleWalletsConfigured()) return null;
  const w = await getDb().chainWalletRef.findUnique({ where: { storeId_role: { storeId: access.storeId, role: "OWNER" } }, select: { address: true, credentialId: true } });
  if (!w) return null;
  // the client key is public by design: Circle ties it to the site's domain
  return { storeId: access.storeId, clientKey: getEnv().CIRCLE_CLIENT_KEY, clientUrl: getEnv().CIRCLE_CLIENT_URL, address: w.address, credentialId: w.credentialId, local: chainConfig()?.local ?? false };
}
