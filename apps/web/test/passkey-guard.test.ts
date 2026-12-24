import { describe, expect, it } from "vitest";
import { passkeyRequestAllowed } from "@/lib/server/auth/passkey-guard";

const req = (path: string, signedIn: boolean, formAction?: string) => {
  const u = new URL(`http://localhost${path}`);
  return passkeyRequestAllowed({ pathname: u.pathname, searchParams: u.searchParams, formAction, signedIn });
};

describe("passkey guard", () => {
  it("lets signed-out users authenticate with a discoverable passkey", () => {
    expect(req("/api/auth/webauthn-options/passkey?action=authenticate", false)).toBe(true);
    expect(req("/api/auth/callback/passkey", false, "authenticate")).toBe(true);
  });

  it("blocks signed-out passkey registration (account pre-hijacking)", () => {
    expect(req("/api/auth/webauthn-options/passkey?action=register&email=victim@x.vn", false)).toBe(false);
    expect(req("/api/auth/webauthn-options/passkey?action=register", false)).toBe(false);
    expect(req("/api/auth/callback/passkey", false, "register")).toBe(false);
  });

  it("blocks the implicit action and email lookups when signed out", () => {
    // no action + unknown email is inferred as "register" by Auth.js
    expect(req("/api/auth/webauthn-options/passkey?email=new@x.vn", false)).toBe(false);
    // email with authenticate would reveal whether the account exists
    expect(req("/api/auth/webauthn-options/passkey?action=authenticate&email=a@x.vn", false)).toBe(false);
  });

  it("allows a signed-in user to add a passkey to their own account", () => {
    expect(req("/api/auth/webauthn-options/passkey?action=register", true)).toBe(true);
    expect(req("/api/auth/callback/passkey", true, "register")).toBe(true);
  });

  it("does not touch other auth routes", () => {
    expect(req("/api/auth/signin/email", false)).toBe(true);
    expect(req("/api/auth/callback/google", false)).toBe(true);
  });
});
