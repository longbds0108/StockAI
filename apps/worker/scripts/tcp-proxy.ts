import { connect, createServer, type Server, type Socket } from "node:net";

/** A TCP proxy in front of a test Postgres: cuts the connection (outage) or delays each direction (SIMULATED distance). */
export class TcpProxy {
  private sockets = new Set<Socket>();
  private server: Server;
  down = false;
  constructor(private readonly target: { host: string; port: number }, private readonly oneWayMs = 0) {
    this.server = createServer((c) => {
      if (this.down) return void c.destroy();
      c.setNoDelay(true);
      const s = connect(this.target.port, this.target.host).setNoDelay(true);
      for (const [a, b] of [[c, s], [s, c]] as const) {
        this.sockets.add(a);
        a.on("data", (d) => (this.oneWayMs ? setTimeout(() => b.writable && b.write(d), this.oneWayMs) : b.write(d)));
        a.on("close", () => (this.sockets.delete(a), b.destroy()));
        a.on("error", () => b.destroy());
      }
    });
  }
  listen(): Promise<number> {
    return new Promise((r) => this.server.listen(0, "127.0.0.1", () => r((this.server.address() as { port: number }).port)));
  }
  /** drops every open connection and refuses new ones */
  cut() {
    this.down = true;
    for (const s of this.sockets) s.destroy();
  }
  restore() {
    this.down = false;
  }
  close() {
    this.cut();
    this.server.close();
  }
}

export function throughProxy(url: string, port: number): string {
  const u = new URL(url);
  u.hostname = "127.0.0.1";
  u.port = String(port);
  return u.toString();
}
export const targetOf = (url: string) => ({ host: new URL(url).hostname || "localhost", port: Number(new URL(url).port || 5432) });
