/**
 * Two connection strings (ADR-004):
 *  - DATABASE_URL: runtime queries. On Neon, the pooled host (`…-pooler…`, PgBouncer in transaction mode).
 *  - DIRECT_URL: migrations, backups and long sessions. On Neon, the same host without `-pooler`.
 * Locally both are the same server and DIRECT_URL can be empty.
 */
export type DbEnv = { DATABASE_URL?: string; DIRECT_URL?: string };

const target = (raw: string) => {
  const u = new URL(raw);
  return { host: u.hostname.replace("-pooler.", "."), db: decodeURIComponent(u.pathname.replace(/^\//, "")) };
};

export function isPooledUrl(raw: string): boolean {
  try {
    return new URL(raw).hostname.includes("-pooler.");
  } catch {
    return false;
  }
}

/** Host and database name only: safe to print. Never the user, password or parameters. */
export function describeUrl(raw: string): string {
  try {
    const u = new URL(raw);
    return `${u.hostname}${u.port ? `:${u.port}` : ""}${u.pathname}`;
  } catch {
    return "(not a URL)";
  }
}

/**
 * URL for schema changes. Prisma Migrate takes a session-level advisory lock, which a transaction pooler cannot hold,
 * so a pooled URL is refused. Both URLs must name the same database: a test or staging run that overrides only
 * DATABASE_URL would otherwise migrate whatever DIRECT_URL in .env points at.
 */
export function migrationUrl(env: DbEnv): string | undefined {
  const url = env.DIRECT_URL || env.DATABASE_URL;
  if (!url) return undefined;
  if (env.DIRECT_URL && env.DATABASE_URL) {
    const a = target(env.DIRECT_URL);
    const b = target(env.DATABASE_URL);
    if (a.host !== b.host || a.db !== b.db) {
      throw new Error(`DIRECT_URL (${a.host}/${a.db}) and DATABASE_URL (${b.host}/${b.db}) are different databases. Set both for the same environment.`);
    }
  }
  if (isPooledUrl(url)) throw new Error("Migrations need the direct connection. Set DIRECT_URL to the host without -pooler.");
  return url;
}
