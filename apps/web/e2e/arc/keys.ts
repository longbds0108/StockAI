import { bytesToHex, getContractAddress, type Hex } from "viem";
import { mnemonicToAccount } from "viem/accounts";

/**
 * Keys for the chain on this computer only. They come from the public test phrase of Foundry and Hardhat, which
 * everybody knows: nothing of value may ever be sent to these addresses.
 */
const PUBLIC_TEST_PHRASE = "test test test test test test test test test test test junk";
const wallet = (addressIndex: number) => {
  const a = mnemonicToAccount(PUBLIC_TEST_PHRASE, { addressIndex });
  return { address: a.address, key: bytesToHex(a.getHdKey().privateKey!) as Hex };
};
/** another factory on every run: the database keeps the vaults of earlier runs, whose chains are gone */
process.env.ARC_E2E_RUN ??= String(1_000 + (Math.floor(Date.now() / 1000) % 1_000_000_000));
export const DEPLOYER = wallet(Number(process.env.ARC_E2E_RUN));
export const EXECUTOR = wallet(1);
export const RESOLVER = wallet(2);
export const SUPPLIER = wallet(3);
/** the first contract the deployer makes */
export const FACTORY = getContractAddress({ from: DEPLOYER.address, nonce: 0n });
export const CHAIN_PORT = 18_547;
export const CIRCLE_PORT = 18_548;
export const RPC_URL = `http://127.0.0.1:${CHAIN_PORT}`;
export const CIRCLE_URL = `http://127.0.0.1:${CIRCLE_PORT}`;
