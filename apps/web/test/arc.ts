import { randomUUID } from "node:crypto";
import { P256, PublicKey, Signature, WebAuthnP256 } from "ox";
import type { Hex } from "viem";

export const ORIGIN = "http://localhost:3000";

/** A software passkey: a real P-256 key that signs real WebAuthn assertions. */
export function makePasskey() {
  const { privateKey, publicKey } = P256.createKeyPair();
  return {
    id: Buffer.from(randomUUID()).toString("base64url"),
    publicKey: PublicKey.toHex(publicKey, { includePrefix: false }),
    sign(challenge: Hex, opts: { origin?: string; rpId?: string } = {}) {
      const { payload, metadata } = WebAuthnP256.getSignPayload({ challenge, origin: opts.origin ?? ORIGIN, rpId: opts.rpId ?? "localhost" });
      const signature = Signature.toHex(P256.sign({ payload, privateKey, hash: true }));
      return { signature, webauthn: { ...metadata, challengeIndex: metadata.challengeIndex!, typeIndex: metadata.typeIndex!, userVerificationRequired: metadata.userVerificationRequired! } };
    },
  };
}
