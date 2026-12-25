# Sourced. Turns a connection URL into libpq variables, so the password is never an argument in the process list.
use_url() {
  eval "$(PG_URL_IN="$1" node -e '
    const u = new URL(process.env.PG_URL_IN);
    const q = (s) => "\x27" + s.replaceAll("\x27", "\x27\\\x27\x27") + "\x27";
    const d = decodeURIComponent;
    const v = { PGHOST: u.hostname, PGPORT: u.port || "5432", PGUSER: d(u.username), PGPASSWORD: d(u.password), PGDATABASE: d(u.pathname.slice(1)), PGSSLMODE: u.searchParams.get("sslmode") || "", PGCHANNELBINDING: u.searchParams.get("channel_binding") || "" };
    for (const [k, x] of Object.entries(v)) console.log(x ? `export ${k}=${q(x)}` : `unset ${k}`);
  ')"
}
