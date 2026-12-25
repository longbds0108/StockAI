#!/usr/bin/env bash
# Backup, restore and migration-rollback drill on throwaway databases (names contain "test").
#   DRILL_SOURCE_URL=postgresql://localhost:5432/stockai_test packages/db/scripts/drill.sh
set -euo pipefail
src="${DRILL_SOURCE_URL:?a TEST database with data in it}"
case "$src" in *test*) ;; *) echo "the source must be a test database" >&2; exit 1 ;; esac
here="$(cd "$(dirname "$0")" && pwd)"
base="${src%/*}"
target="$base/stockai_restore_test"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"; psql "$base/postgres" -qc "DROP DATABASE IF EXISTS stockai_restore_test WITH (FORCE)"' EXIT
psql "$base/postgres" -qc "DROP DATABASE IF EXISTS stockai_restore_test WITH (FORCE)" -c "CREATE DATABASE stockai_restore_test"
# exact content of every table, order-independent
fingerprint() {
  psql "$1" -Atc "SELECT format('SELECT %L, count(*), coalesce(sum(hashtextextended(t::text, 0)::numeric), 0) FROM %I t;', table_name, table_name) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1" | psql "$1" -At
}
fail() { echo "FAIL $1"; exit 1; }

file="$(DIRECT_URL="$src" "$here/backup.sh" "$tmp")"
RESTORE_URL="$target" "$here/restore.sh" "$file"
fingerprint "$src" > "$tmp/a"; fingerprint "$target" > "$tmp/b"
cmp -s "$tmp/a" "$tmp/b" || { diff "$tmp/a" "$tmp/b" | head; fail "restored content differs"; }
echo "PASS restore: $(wc -l < "$tmp/a" | tr -d ' ') tables identical, $(awk -F'|' '{s+=$2} END {print s}' "$tmp/a") rows"
if RESTORE_URL="$target" "$here/restore.sh" "$file" 2>/dev/null; then fail "restored over existing tables"; else echo "PASS restore refuses a database that is not empty"; fi

m=20261225090000_cloud_infrastructure
psql "$target" -qc "UPDATE storage_uploads SET status = 'DELETED' WHERE status NOT IN ('COMMITTED', 'DELETED')"
fingerprint "$target" | grep -vE '^(rate_limits|storage_uploads|worker_heartbeats|_prisma_migrations|idempotency_records)\|' > "$tmp/before"
psql "$target" -v ON_ERROR_STOP=1 -qf "$here/../prisma/rollback/$m.down.sql"
[ "$(psql "$target" -Atc "SELECT count(*) FROM information_schema.tables WHERE table_name IN ('rate_limits', 'storage_uploads', 'worker_heartbeats')")" = "0" ] || fail "rollback left tables behind"
(cd "$here/.." && DATABASE_URL="$target" DIRECT_URL="$target" pnpm exec prisma migrate deploy >/dev/null)
fingerprint "$target" | grep -vE '^(rate_limits|storage_uploads|worker_heartbeats|_prisma_migrations|idempotency_records)\|' > "$tmp/after"
cmp -s "$tmp/before" "$tmp/after" || fail "business data changed by rollback and re-apply"
echo "PASS rollback of $m and re-apply: business data unchanged"
