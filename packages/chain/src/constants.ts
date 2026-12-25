import { arcTestnet } from "viem/chains";

/** Arc Testnet only. Hard-coded: no setting can point StockAI at another chain. */
export const CHAIN_ID = 5042002 as const;
export const USDC = "0x3600000000000000000000000000000000000000" as const;
/** ERC-4337 entry point 0.7, through which the owner's smart wallet acts */
export const ENTRY_POINT = "0x0000000071727De22E5E9d8BAf0edAc6f37da032" as const;
export const DEFAULT_RPC = "https://rpc.testnet.arc.io";
export const EXPLORER = "https://explorer.testnet.arc.io";
export { arcTestnet };
if (arcTestnet.id !== CHAIN_ID) throw new Error("viem's arcTestnet is not chain 5042002");

/** The ERC-20 view of USDC has 6 decimals; the native gas balance shows the same money with 18. Never add the two. */
export const USDC_DECIMALS = 6;
export const NATIVE_DECIMALS = 18;
const SCALE = 10n ** 12n;
/** gas amounts for display, in USDC units, rounded up so a cost is never shown too low */
export const nativeToUsdcCeil = (wei: bigint): bigint => (wei + SCALE - 1n) / SCALE;

/** Limits fixed at deployment (test USDC, 6 decimals): 2 per order, 4 per day, 8 per 30 days, 4 locked at once. */
export const CEILINGS = { maxOrder: 2_000_000n, maxDaily: 4_000_000n, maxPeriod: 8_000_000n, maxLocked: 4_000_000n } as const;
export const RESOLVER_PERIOD_S = 7 * 86_400;
export const MIN_STAGE_S = 3_600;
export const MAX_ORDER_LIFE_S = 90 * 86_400;

const LOOPBACK = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/;
/** A chain on this computer, for tests. Its transactions are not on Arc Testnet, so they get no explorer link. */
export const isLocalRpc = (url: string) => LOOPBACK.test(url);
export const explorerTx = (hash: string, rpcUrl: string): string | null => (isLocalRpc(rpcUrl) ? null : `${EXPLORER}/tx/${hash}`);
export const explorerAddress = (address: string, rpcUrl: string): string | null => (isLocalRpc(rpcUrl) ? null : `${EXPLORER}/address/${address}`);
