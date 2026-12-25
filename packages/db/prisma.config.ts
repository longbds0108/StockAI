import path from "node:path";
import { config } from "dotenv";
import { defineConfig } from "prisma/config";
import { migrationUrl } from "./src/urls";

// One env file at the repo root for every workspace (absent in containers and on Vercel).
config({ path: path.resolve(import.meta.dirname, "../../.env"), quiet: true });

// `prisma generate` runs at every install (also on Vercel, where only the pooled DATABASE_URL is set) and never
// connects, so the direct-connection rule applies to every other command but not to it.
const url = process.argv.includes("generate") ? undefined : migrationUrl(process.env);

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  ...(url ? { datasource: { url } } : {}),
});
