import { createHash } from "node:crypto";

/**
 * Delivery evidence hashes (ADR-003, M4 interface). Pure and deterministic: the same proofs always give the same
 * hashes, on any machine. Canonical JSON = keys sorted, no whitespace, strings and integers only (no floats, no
 * undefined). Changing this format requires a new manifest version; old hashes keep their version.
 */
export const EVIDENCE_MANIFEST_VERSION = 1;
export const PROOF_KINDS = ["PHOTO", "TRACKING", "DELIVERY_NOTE", "INVOICE", "NOTE"] as const;
export type ProofKind = (typeof PROOF_KINDS)[number];
/** kinds that must name an uploaded evidence file */
export const FILE_PROOF_KINDS: readonly ProofKind[] = ["PHOTO", "DELIVERY_NOTE", "INVOICE"];

export type ProofRecord = {
  orderId: string;
  kind: ProofKind;
  documentSha256: string | null;
  trackingNumber: string | null;
  note: string | null;
  recordedBy: string;
  at: Date;
};

type Json = string | number | boolean | null | Json[] | { [k: string]: Json };

/** Canonical JSON: object keys sorted by code point, arrays in order, no whitespace. */
export function canonicalJson(value: Json): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k] as Json)}`).join(",")}}`;
}

const sha256Hex = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

/** Hash of one proof record. Free text is part of the hash, so an edited note would change it. */
export function proofHashOf(p: ProofRecord): string {
  return sha256Hex(
    canonicalJson({
      type: "delivery-proof",
      v: EVIDENCE_MANIFEST_VERSION,
      orderId: p.orderId,
      kind: p.kind,
      documentSha256: p.documentSha256,
      trackingNumber: p.trackingNumber,
      note: p.note,
      recordedBy: p.recordedBy,
      at: p.at.toISOString(),
    }),
  );
}

export type ManifestItem = { proofHash: string; kind: ProofKind; documentSha256: string | null; at: string };

/**
 * Manifest of all proofs of one order, sorted by proof hash, and its SHA-256 (the evidence hash). A dispute stores
 * the evidence hash at open time; recomputing the manifest later proves which proofs existed then.
 */
export function evidenceManifest(orderId: string, proofs: ManifestItem[]) {
  const items = [...proofs].sort((a, b) => (a.proofHash < b.proofHash ? -1 : a.proofHash > b.proofHash ? 1 : 0));
  const json = canonicalJson({
    type: "order-evidence",
    v: EVIDENCE_MANIFEST_VERSION,
    orderId,
    items: items.map((i) => ({ proofHash: i.proofHash, kind: i.kind, documentSha256: i.documentSha256, at: i.at })),
  });
  return { version: EVIDENCE_MANIFEST_VERSION, count: items.length, json, evidenceHash: sha256Hex(json) };
}
