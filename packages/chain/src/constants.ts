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

/** The contract needs ceilings. From here on they mean "none": the largest amount the app can enter (ADR-010). */
export const NO_CEILING = 999_999_999_000_000n;
export const CEILINGS = { maxOrder: NO_CEILING, maxDaily: NO_CEILING, maxPeriod: NO_CEILING, maxLocked: NO_CEILING } as const;
/** Factories of StockAI before the present one. Their vaults keep their own low ceilings and go on working. */
export const EARLIER_FACTORIES: readonly string[] = ["0x0bd45a90a94d8d5b68cccc637e07d739571cb2c1"];
export const RESOLVER_PERIOD_S = 7 * 86_400;
export const MIN_STAGE_S = 3_600;
export const MAX_ORDER_LIFE_S = 90 * 86_400;

const LOOPBACK = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/;
/** A chain on this computer, for tests. Its transactions are not on Arc Testnet, so they get no explorer link. */
export const isLocalRpc = (url: string) => LOOPBACK.test(url);
export const explorerTx = (hash: string, rpcUrl: string): string | null => (isLocalRpc(rpcUrl) ? null : `${EXPLORER}/tx/${hash}`);
export const explorerAddress = (address: string, rpcUrl: string): string | null => (isLocalRpc(rpcUrl) ? null : `${EXPLORER}/address/${address}`);
