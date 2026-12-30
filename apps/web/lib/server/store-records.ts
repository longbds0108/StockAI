import { cache } from "react";
import { latestDoneRun } from "@stockai/forecast/db";
import { getDb } from "./db";

/**
 * Records that several parts of one page need. Each is read once while a page is made; `cache` forgets everything when
 * the page is done, and outside a page (API routes) every call reads the database again. Never use these inside a
 * transaction, and check the permission first as always.
 */
export const storeRecord = cache((storeId: string) => getDb().store.findUniqueOrThrow({ where: { id: storeId } }));
export const vaultRecord = cache((storeId: string) => getDb().chainVault.findUnique({ where: { storeId } }));
export const ownerWalletRecord = cache((storeId: string) => getDb().ownerWallet.findUnique({ where: { storeId } }));
export const budgetRecord = cache((storeId: string) => getDb().storeBudget.findUnique({ where: { storeId } }));
export const latestForecast = cache((storeId: string) => latestDoneRun(getDb(), storeId));
