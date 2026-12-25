import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  root: path.resolve(import.meta.dirname, ".."),
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "..") } },
  test: { environment: "node", include: ["compat/*.test.ts"], setupFiles: ["compat/setup.ts"], testTimeout: 600_000, hookTimeout: 60_000, fileParallelism: false },
});
