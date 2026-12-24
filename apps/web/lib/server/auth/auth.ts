import NextAuth, { type NextAuthConfig } from "next-auth";
import Google from "next-auth/providers/google";
import Passkey from "next-auth/providers/passkey";
import type { EmailConfig } from "next-auth/providers/email";
import { PrismaAdapter } from "@auth/prisma-adapter";
import { getDb } from "../db";
import { devEmailTransport, getEnv, googleEnabled } from "../env";
import { hitRateLimit } from "../rate-limit";
import { putDevLink } from "./dev-mailbox";

function emailProvider(): EmailConfig {
  return {
    id: "email",
    type: "email",
    name: "Email",
    from: "StockAI <no-reply@stockai.local>",
    maxAge: 10 * 60,
    normalizeIdentifier: (identifier) => identifier.trim().toLowerCase(),
    async sendVerificationRequest({ identifier, url, expires }) {
      if (hitRateLimit(`magic:${identifier}`, 5, 10 * 60 * 1000)) {
        throw new Error("Too many sign-in emails. Try again later.");
      }
      if (!devEmailTransport()) {
        // No email service is configured for non-local environments yet: fail closed.
        throw new Error("Email sign-in is not configured for this environment.");
      }
      putDevLink({ email: identifier, url, expires });
      console.info(`[auth] Magic link for ${identifier} (local only): ${url}`);
    },
  };
}

const config = (): NextAuthConfig => {
  const env = getEnv();
  process.env.AUTH_URL ??= env.APP_URL;
  return {
    adapter: PrismaAdapter(getDb() as never),
    secret: env.AUTH_SECRET,
    trustHost: env.APP_ENV === "local",
    session: { strategy: "database", maxAge: 30 * 24 * 60 * 60, updateAge: 24 * 60 * 60 },
    pages: { signIn: "/login", verifyRequest: "/login/verify", error: "/login" },
    // Passkeys: sign-in for anyone, registration only for signed-in users (enforced in the auth route).
    experimental: { enableWebAuthn: true },
    providers: [
      emailProvider(),
      Passkey({}),
      ...(googleEnabled() ? [Google({ clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET })] : []),
    ],
    callbacks: {
      session({ session, user }) {
        if (session.user && user) session.user.id = user.id;
        return session;
      },
    },
  };
};

export const { handlers, auth, signIn, signOut } = NextAuth(config);
