import { encodeAbiParameters, keccak256, stringToHex, type Address, type Hex } from "viem";
import { CHAIN_ID, USDC } from "./constants";

/** What the owner's signature on `authorizeOrder` stands for. Everything here is frozen in escrow_terms. */
export type Terms = {
  vault: Address;
  buyer: Address;
  supplier: Address;
  orderNumber: string;
  revision: number;
  /** SHA-256 of the approved order content (lines, prices, dates), hex without 0x */
  contentHash: string;
  amount: bigint;
  authExpiry: bigint;
  confirmDeadline: bigint;
  shipDeadline: bigint;
  inspectionDeadline: bigint;
  salt: Hex;
};
const TERMS_TYPE = keccak256(stringToHex("StockAI escrow terms v1"));

export function termsHash(t: Terms): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        { type: "bytes32" }, { type: "uint256" }, { type: "address" }, { type: "address" }, { type: "address" }, { type: "address" }, { type: "string" }, { type: "uint256" },
        { type: "bytes32" }, { type: "uint256" }, { type: "uint64" }, { type: "uint64" }, { type: "uint64" }, { type: "uint64" }, { type: "bytes32" },
      ],
      [TERMS_TYPE, BigInt(CHAIN_ID), USDC, t.vault, t.buyer, t.supplier, t.orderNumber, BigInt(t.revision), `0x${t.contentHash}`, t.amount, t.authExpiry, t.confirmDeadline, t.shipDeadline, t.inspectionDeadline, t.salt],
    ),
  );
}

/** The order's id inside the vault. The random salt keeps order numbers from being guessed out of public data. */
export const chainOrderId = (vault: Address, orderUuid: string, revision: number, salt: Hex): Hex =>
  keccak256(encodeAbiParameters([{ type: "uint256" }, { type: "address" }, { type: "string" }, { type: "uint256" }, { type: "bytes32" }], [BigInt(CHAIN_ID), vault, orderUuid, BigInt(revision), salt]));
