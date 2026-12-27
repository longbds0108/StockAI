import { createServer } from "node:http";
import type { Address } from "viem";
import { startLocalChain } from "@stockai/chain/testing";
import { answerApi, circleSimulation, readBody } from "../../test/circle-sim";
import { CHAIN_PORT, CIRCLE_PORT, DEPLOYER, EXECUTOR, FACTORY, RESOLVER, SUPPLIER } from "./keys";

/**
 * SIMULATION for browser tests: a chain on this computer, plus Circle's server API and what its window asks for. The
 * page runs the real SDK, the web server makes the real requests; only Circle's servers and Arc Testnet are replaced.
 * Nothing here is evidence of a payment on Arc Testnet.
 */
const chain = await startLocalChain(CHAIN_PORT, DEPLOYER.key);
if (chain.factory.toLowerCase() !== FACTORY.toLowerCase()) throw new Error("the factory is not where the tests expect it");
for (const w of [EXECUTOR, RESOLVER, SUPPLIER]) await chain.wallet(w.key);
const sim = circleSimulation(chain);

createServer(async (req, res) => {
  const send = (status: number, value: unknown) => void res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
  try {
    if (req.url === "/health") return send(200, { ok: true, simulation: true, factory: chain.factory });
    if (await answerApi(sim, req, res)) return;
    const b = (await readBody(req)) as Record<string, string>;
    switch (req.url) {
      // the faucet of the simulation, and its mailbox
      case "/test/mint": await chain.mint(b.to as Address, BigInt(b.amount!)); return send(200, { ok: true });
      case "/test/code": return send(200, { code: sim.lastCode() });
      // the window's own requests
      case "/simulation/verify": return send(200, { result: sim.verify(b.deviceToken!, b.otpToken!, b.code!) });
      case "/simulation/confirm": return send(200, { ok: await sim.confirm(b.challengeId!, b) });
      default: return send(404, {});
    }
  } catch (e) {
    console.error(`[simulation] ${req.url}:`, (e as Error).message);
    send(500, { error: "simulation failed" });
  }
}).listen(CIRCLE_PORT, "127.0.0.1");
for (const s of ["SIGTERM", "SIGINT"] as const) process.on(s, () => { chain.stop(); process.exit(0); });
process.on("exit", () => chain.stop());
