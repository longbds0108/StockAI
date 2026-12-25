import NextAuth, { type NextAuthConfig } from "next-auth";
import Google from "next-auth/providers/google";
import Passkey from "next-auth/providers/passkey";
import type { EmailConfig } from "next-auth/providers/email";
import { PrismaAdapter } from "@auth/prisma-adapter";
import { getDb } from "../db";
import { devEmailTransport, emailEnabled, getEnv, googleEnabled } from "../env";
import { hitIpRateLimit, hitRateLimit } from "../rate-limit";
import { putDevLink } from "./dev-mailbox";
import { sendSignInEmail } from "./email";

function emailProvider(): EmailConfig {
  return {
    id: "email",
    type: "email",
    name: "Email",
    from: "StockAI <no-reply@stockai.local>",
    maxAge: 10 * 60,
    normalizeIdentifier: (identifier) => identifier.trim().toLowerCase(),
    async sendVerificationRequest({ identifier, url, expires, request }) {
      // per address first: one address cannot be used to flood many mailboxes
      if (await hitIpRateLimit(request.headers, "magic", 20, 10 * 60 * 1000)) {
        throw new Error("Too many sign-in emails. Try again later.");
      }
      if (await hitRateLimit(`magic:${identifier}`, 5, 10 * 60 * 1000)) {
        throw new Error("Too many sign-in emails. Try again later.");
      }
      // the login page already shows email sign-in as off; a direct call fails the same way
      if (!emailEnabled()) throw new Error("Email sign-in is not configured for this environment.");
      if (!devEmailTransport()) return sendSignInEmail(identifier, url);
      putDevLink({ email: identifier, url, expires });
      console.info(`[auth] Magic link for ${identifier} (local only): ${url}`);
    },
  };
}

const config = (): NextAuthConfig => {
  const env = getEnv();
  // one source for callback and sign-in URLs. The request's Host header is never used to build them.
  process.env.AUTH_URL = env.APP_URL;
  return {
    adapter: PrismaAdapter(getDb() as never),
    secret: env.AUTH_SECRET,
    trustHost: true, // safe: AUTH_URL above fixes the origin. Without it, a hosted build refuses every sign-in.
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
      // this object is also what /api/auth/session answers: name the fields, so the session token never gets into it
      session({ session, user }) {
        const createdAt = (session as unknown as { createdAt?: Date }).createdAt;
        return {
          user: { id: user.id, name: user.name, email: user.email, image: user.image },
          expires: session.expires,
          signedInAt: createdAt?.toISOString(),
        };
      },
    },
  };
};

export const { handlers, auth, signIn, signOut } = NextAuth(config);
