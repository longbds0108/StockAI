import { randomInt } from "node:crypto";
import { headers } from "next/headers";
import NextAuth, { type NextAuthConfig } from "next-auth";
import Google from "next-auth/providers/google";
import type { Adapter } from "next-auth/adapters";
import type { EmailConfig } from "next-auth/providers/email";
import { PrismaAdapter } from "@auth/prisma-adapter";
import { getDb } from "../db";
import { devEmailTransport, emailEnabled, getEnv, googleEnabled } from "../env";
import { hitIpRateLimit, hitRateLimit } from "../rate-limit";
import { putDevCode } from "./dev-mailbox";
import { countedAs, rememberDevice } from "./device";
import { sendSignInEmail } from "./email";
import { googleMayEnter } from "./google";

/** A sign-in code is short, so it lives briefly; how often it may be tried is limited in email-code.ts. */
export const CODE_LIFE_S = 10 * 60;
const newCode = () => String(randomInt(0, 1_000_000)).padStart(6, "0");

function emailProvider(): EmailConfig {
  return {
    id: "email",
    type: "email",
    name: "Email",
    from: "StockAI <no-reply@stockai.local>",
    maxAge: CODE_LIFE_S,
    generateVerificationToken: newCode,
    normalizeIdentifier: (identifier) => identifier.trim().toLowerCase(),
    async sendVerificationRequest({ identifier, token, expires }) {
      // the login page already shows email sign-in as off; a direct call fails the same way
      if (!emailEnabled()) throw new Error("Email sign-in is not configured for this environment.");
      if (!devEmailTransport()) return sendSignInEmail(identifier, token);
      putDevCode({ email: identifier, code: token, expires });
      console.info(`[auth] Sign-in code for ${identifier} (local only): ${token}`);
    },
  };
}

/**
 * True when no more codes may be sent now. Auth.js stores the new code while it sends it, and a stored code replaces the
 * earlier one, so this is asked before either: a refused request must not void the code somebody else is about to type.
 */
async function tooManyCodes(email: string): Promise<boolean> {
  // per client first: one client cannot be used to flood many mailboxes
  if (await hitIpRateLimit(await headers(), "magic", 20, 10 * 60 * 1000)) return true;
  return hitRateLimit(`magic:${(await countedAs(email)).key}`, 5, 10 * 60 * 1000);
}

/** A new code replaces the earlier ones of the same address: with several valid at once, a guess would be easier. */
function adapter(): Adapter {
  const db = getDb();
  return {
    ...PrismaAdapter(db as never),
    async createVerificationToken({ identifier, token, expires }) {
      await db.$transaction([db.verificationToken.deleteMany({ where: { identifier } }), db.verificationToken.create({ data: { identifier, token, expires } })]);
      return { identifier, token, expires };
    },
  };
}

const config = (): NextAuthConfig => {
  const env = getEnv();
  // one source for callback and sign-in URLs. The request's Host header is never used to build them.
  process.env.AUTH_URL = env.APP_URL;
  return {
    adapter: adapter(),
    secret: env.AUTH_SECRET,
    trustHost: true, // safe: AUTH_URL above fixes the origin. Without it, a hosted build refuses every sign-in.
    session: { strategy: "database", maxAge: 30 * 24 * 60 * 60, updateAge: 24 * 60 * 60 },
    pages: { signIn: "/login", verifyRequest: "/login/verify", error: "/login" },
    // two ways in and no others: a code by email, and Google (ADR-009)
    providers: [
      emailProvider(),
      ...(googleEnabled() ? [
        // linking by address is "dangerous" without a check of its own: the signIn callback below makes it (google.ts)
        Google({ clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET, allowDangerousEmailAccountLinking: true }),
      ] : []),
    ],
    events: {
      // runs once per successful sign-in, with a code and with Google alike
      async signIn({ user }) {
        if (user.email) await rememberDevice(user.email);
      },
    },
    callbacks: {
      async signIn({ user, email, account, profile }) {
        if (account?.provider === "google") {
          const may = await googleMayEnter(account, profile);
          return may === "use-code" ? "/login?error=GoogleUseCode" : may === "yes";
        }
        if (!email?.verificationRequest) return true;
        return !user.email || (await tooManyCodes(user.email)) ? "/login?error=EmailSignin" : true;
      },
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
