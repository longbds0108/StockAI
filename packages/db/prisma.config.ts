import path from "node:path";
import { config } from "dotenv";
import { defineConfig } from "prisma/config";
import { migrationUrl } from "./src/urls";

// One env file at the repo root for every workspace (absent in containers and on Vercel).
config({ path: path.resolve(import.meta.dirname, "../../.env"), quiet: true });

const url = migrationUrl(process.env);

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  // `prisma generate` runs at install time, where no database exists: only migrate commands need a URL.
  ...(url ? { datasource: { url } } : {}),
});
