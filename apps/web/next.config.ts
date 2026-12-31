import path from "node:path";
import { config } from "dotenv";
import type { NextConfig } from "next";
import { contentSecurityPolicy } from "./lib/csp";

// Single env file at the repo root, shared with Prisma and tests.
config({ path: path.resolve(process.cwd(), "../../.env"), quiet: true });

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ["@stockai/shared", "@stockai/chain", "@stockai/domain", "@stockai/db", "@stockai/documents", "@stockai/forecast"],
  // libraries with native or wasm parts stay plain Node requires
  serverExternalPackages: ["sharp", "unpdf"],
  // the landing page photos: AVIF where the browser reads it, else WebP
  images: { formats: ["image/avif", "image/webp"] },
  // a page opened (or asked for under the pointer) less than half a minute ago shows at once instead of loading again. Every change made in this browser
  // empties this (lib/client/router.tsx), and the server checks the current version again before any write
  experimental: { staleTimes: { dynamic: 30, static: 30 } },
  async headers() {
    return [
      {
        // every path except the private document file route, which sets its own framing rules and content policy
        source: "/:path((?!api/v1/stores/[^/]+/documents/[^/]+/file$).*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
        ],
      },
      {
        // what is no page and has no inline script: the API and files. Pages get theirs, with a nonce, from proxy.ts
        source: "/:path((?!api/v1/stores/[^/]+/documents/[^/]+/file$)(?:api/|_next/|images/|icon.svg$).*)",
        headers: [{ key: "Content-Security-Policy-Report-Only", value: contentSecurityPolicy({ development: process.env.NODE_ENV === "development" }) }],
      },
    ];
  },
};

export default nextConfig;
