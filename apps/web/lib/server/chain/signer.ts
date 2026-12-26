import type { OwnerSigner } from "../../client/owner-wallet";
import { getDb } from "../db";
import { circleWalletsConfigured, getEnv } from "../env";
import { hasPermission, type StoreAccess } from "../permissions/access";
import { chainConfig } from "./config";

/** What the browser needs to open the owner's wallet at Circle. Null when this person or this server cannot. */
export async function ownerSigner(access: StoreAccess): Promise<OwnerSigner | null> {
  if (!hasPermission(access, "treasury.manage") || !circleWalletsConfigured()) return null;
  const w = await getDb().ownerWallet.findUnique({ where: { storeId: access.storeId }, select: { address: true } });
  if (!w) return null;
  // the app id is public by design
  return { storeId: access.storeId, userId: access.userId, appId: getEnv().CIRCLE_APP_ID, address: w.address, local: chainConfig()?.local ?? false };
}
