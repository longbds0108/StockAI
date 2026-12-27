import { build } from "esbuild";

/** One file for production: `node dist/index.mjs`, no TypeScript loader, no workspace links, nothing left outside. */
const result = await build({
  entryPoints: ["src/index.ts"],
  outfile: "dist/index.mjs",
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  external: ["pg-native"],
  // CommonJS packages inside the bundle still call require()
  banner: { js: 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);' },
  sourcemap: true,
  legalComments: "none",
  metafile: true,
  logLevel: "warning",
});
const out = result.metafile.outputs["dist/index.mjs"];
console.log(`dist/index.mjs ${(out.bytes / 1024 / 1024).toFixed(1)} MiB, external: ${[...new Set(out.imports.filter((i) => i.external && !i.path.startsWith("node:")).map((i) => i.path))].join(", ")}`);
