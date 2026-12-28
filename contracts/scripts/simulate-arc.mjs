// Runs simulation/ArcSmoke.sol against the real Arc Testnet with eth_call: read-only. No key, no signature, no transaction,
// nothing stays on the network. It shows that the vault works with Arc's own USDC before anything is deployed.
//   forge build simulation && node scripts/simulate-arc.mjs
// (kept out of test/: Foundry compiles contracts there in a way that only its own test runner can execute)
import { readFileSync } from "node:fs";
const rpc = "https://rpc.testnet.arc.io";
const call = async (method, params) => {
  const r = await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }).then((x) => x.json());
  if (r.error) throw new Error(`${method}: ${r.error.message} ${r.error.data ?? ""}`);
  return r.result;
};
if (Number(await call("eth_chainId", [])) !== 5042002) throw new Error("this is not Arc Testnet");
const artifact = JSON.parse(readFileSync(new URL("../out/ArcSmoke.sol/ArcSmoke.json", import.meta.url), "utf8"));
// eth_call needs a sender that holds 3 test USDC: any recent sender does. Nothing is taken from it.
// One block can be empty or hold only small wallets, so it looks back over a few.
const latest = Number(await call("eth_blockNumber", []));
const seen = new Set();
let from;
for (let n = latest; !from && n > latest - 40 && n >= 0; n--) {
  const block = await call("eth_getBlockByNumber", [`0x${n.toString(16)}`, true]);
  for (const { from: a } of block?.transactions ?? []) {
    if (seen.has(a)) continue;
    seen.add(a);
    if (BigInt(await call("eth_getBalance", [a, "latest"])) > 4n * 10n ** 18n) { from = a; break; }
  }
}
if (!from) throw new Error("no sender with enough test USDC in the last 40 blocks; run it again");
const out = await call("eth_call", [{ from, value: `0x${(3n * 10n ** 18n).toString(16)}`, data: artifact.bytecode.object }, "latest"]);
const [supplier, owner, free, locked, balance, number] = out.slice(2).match(/.{64}/g).map((x) => BigInt(`0x${x}`));
const usdc = (v) => Number(v) / 1e6;
// 3 in; 1 paid + 0.2 of the disputed 0.5 to the supplier; 1 withdrawn by the owner; the rest stays free
const ok = supplier === 1_200_000n && owner === 1_000_000n && free === 800_000n && locked === 0n && balance === 800_000n;
console.log(JSON.stringify({ kind: "READ-ONLY SIMULATION, no transaction", chainId: 5042002, block: Number(number), supplierGot: usdc(supplier), ownerWithdrew: usdc(owner), vaultFree: usdc(free), vaultLocked: usdc(locked), vaultBalance: usdc(balance), ok }, null, 2));
if (!ok) process.exit(1);
