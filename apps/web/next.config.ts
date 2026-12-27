import path from "node:path";
import { config } from "dotenv";
import type { NextConfig } from "next";

// Single env file at the repo root, shared with Prisma and tests.
config({ path: path.resolve(process.cwd(), "../../.env"), quiet: true });

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ["@stockai/shared", "@stockai/chain", "@stockai/domain", "@stockai/db", "@stockai/documents", "@stockai/forecast"],
  // native/wasm/worker-based libraries stay plain Node requires
  serverExternalPackages: ["sharp", "unpdf", "tesseract.js"],
  // the landing page photos: AVIF where the browser reads it, else WebP
  images: { formats: ["image/avif", "image/webp"] },
  async headers() {
    return [
      {
        // every path except the private document file route, which sets its own framing rules
        source: "/:path((?!api/v1/stores/[^/]+/documents/[^/]+/file$).*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
