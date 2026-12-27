// Writes the ABI of the two contracts, taken from the build, to packages/chain/src/abi.ts.
//   pnpm --filter @stockai/contracts abi          write
//   pnpm --filter @stockai/contracts abi --check  fail when the file does not match the build
import { readFileSync, writeFileSync } from "node:fs";
const read = (name) => JSON.parse(readFileSync(new URL(`../out/${name}.sol/${name}.json`, import.meta.url), "utf8")).abi;
const line = (abi) => `[\n${abi.map((x) => `  ${JSON.stringify(x)},`).join("\n")}\n]`;
const text = `// Generated from the contract build by contracts/scripts/export-abi.mjs. Do not edit.
export const vaultAbi = ${line(read("MerchantVault"))} as const;

export const factoryAbi = ${line(read("MerchantVaultFactory"))} as const;
`;
const target = new URL("../../packages/chain/src/abi.ts", import.meta.url);
if (process.argv.includes("--check")) {
  if (readFileSync(target, "utf8") !== text) {
    console.error("packages/chain/src/abi.ts does not match the contracts. Run: pnpm --filter @stockai/contracts abi");
    process.exit(1);
  }
} else writeFileSync(target, text);
