import { build } from "esbuild";

/**
 * One file for production: `node dist/index.mjs`, no TypeScript loader and no workspace links. Packages that load
 * native code, WebAssembly or their own worker files stay outside and are the worker's only runtime dependencies.
 */
const result = await build({
  entryPoints: ["src/index.ts"],
  outfile: "dist/index.mjs",
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  external: ["sharp", "tesseract.js", "@tesseract.js-data/vie", "unpdf", "pg-native"],
  // CommonJS packages inside the bundle still call require()
  banner: { js: 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);' },
  sourcemap: true,
  legalComments: "none",
  metafile: true,
  logLevel: "warning",
});
const out = result.metafile.outputs["dist/index.mjs"];
console.log(`dist/index.mjs ${(out.bytes / 1024 / 1024).toFixed(1)} MiB, external: ${[...new Set(out.imports.filter((i) => i.external && !i.path.startsWith("node:")).map((i) => i.path))].join(", ")}`);
