# Sourced by migrate-neon.sh and neon-branch-check.sh. Keeps a script away from the wrong database and secrets out of the output.
{ set +x; } 2>/dev/null # never trace: a trace would print the connection string
unset DEBUG PSQLRC PGOPTIONS
guard_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$guard_dir/../../.." && pwd)"
source "$guard_dir/pgenv.sh"
test_mode="${SETUP_NEON_TEST:-}" # the scripts' own test: a local server
evidence_dir="$repo/.data/migration-evidence" # ignored by Git
# a local rehearsal must never count as the proof that --production asks for
[ -z "$test_mode" ] || evidence_dir="$repo/.data/migration-evidence-test"
health_url="https://stockai-bay.vercel.app/api/health/ready"
stop() { echo "DỪNG: $1" >&2; exit 1; }
sql() { PSQLRC=/dev/null psql -X -v ON_ERROR_STOP=1 -Atqc "$1"; }
# connection strings and host names never reach the screen or a log
redact() { sed -E 's#postgres(ql)?://[^[:space:]"'"'"'`]+#[đã ẩn]#g; s#ep-[a-z0-9-]+(\.[a-z0-9-]+)*\.neon\.tech#[đã ẩn]#g; s#npg_[A-Za-z0-9]+#[đã ẩn]#g'; }
sha() { shasum -a 256 | cut -c1-16; }

# asks for the owner string without showing it; sets $url and libpq's variables
read_owner_url() {
  local input
  echo "$1"
  IFS= read -rs input
  echo
  url="$(printf %s "$input" | grep -oE "postgres(ql)?://[^'\" ]+" | head -1 || true)"
  input=""
  [ -n "$url" ] || stop "không thấy chuỗi bắt đầu bằng postgresql:// . Chưa thay đổi gì."
  url="${url/-pooler./.}"
  use_url "$url" 2>/dev/null || stop "chuỗi kết nối không đọc được. Chưa thay đổi gì."
  if [ -z "$test_mode" ]; then
    case "$PGHOST" in *.neon.tech) ;; *) stop "máy chủ này không phải Neon. Chưa thay đổi gì." ;; esac
    export PGSSLMODE="${PGSSLMODE:-require}"
  fi
  case "$PGUSER" in stockai_web | stockai_worker | stockai_payments) stop "đây là vai trò $PGUSER, không phải tài khoản chủ. Chưa thay đổi gì." ;; esac
  sql "SELECT 1" >/dev/null 2>&1 || stop "không kết nối được. Chưa thay đổi gì."
  [ "$(sql "SELECT to_regclass('public._prisma_migrations') IS NOT NULL AND (SELECT count(*) FROM pg_roles WHERE rolname IN ('stockai_web', 'stockai_worker')) = 2")" = "t" ] || stop "database này chưa được chuẩn bị bằng setup-neon.sh. Chưa thay đổi gì."
}

# the server's short name, without number, region or password: enough to compare with the Neon console
server_name() { printf %s "${PGHOST%%.*}" | cut -d- -f1-3; }

# The production worker writes a heartbeat every 30 s. A Neon branch is a copy: its heartbeat stands still.
# Prints "live", "copy" or "unknown". Unknown is always treated as "do not touch".
database_kind() {
  local a b n health
  n="$(sql "SELECT count(*) FROM pg_stat_activity WHERE usename IN ('stockai_web', 'stockai_worker', 'stockai_payments') AND datname = current_database()")" || { echo unknown; return; }
  [ "$n" = "0" ] || { echo "  Lý do: web hoặc worker đang kết nối vào database này ($n kết nối)." >&2; echo live; return; }
  a="$(sql "SELECT coalesce(max(last_seen_at)::text, 'none') || '|' || coalesce(extract(epoch FROM now() - max(last_seen_at)) < 120, false) FROM worker_heartbeats")" || { echo unknown; return; }
  if [ "${a##*|}" = "true" ]; then # fresh: production, or a branch made a moment ago
    sleep "${NEON_TEST_WAIT:-75}"
    b="$(sql "SELECT coalesce(max(last_seen_at)::text, 'none') || '|' || coalesce(extract(epoch FROM now() - max(last_seen_at)) < 120, false) FROM worker_heartbeats")" || { echo unknown; return; }
    [ "${a%%|*}" = "${b%%|*}" ] || { echo "  Lý do: worker thật vẫn đang ghi tín hiệu vào database này." >&2; echo live; return; }
  fi
  # it stands still here. That proves a copy only while production's own heartbeat is running.
  if [ -n "$test_mode" ]; then health="$(cat "${NEON_TEST_HEALTH:-/dev/null}")"; else health="$(curl -fsS -m 30 "$health_url" 2>/dev/null || true)"; fi
  case "$health" in *'"database":"ok"'*'"worker":"ok"'*) echo copy ;; *) echo unknown ;; esac
}

# --- migrations
pending_migrations() {
  local done_list m
  done_list="$(sql "SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL")"
  for m in "$repo"/packages/db/prisma/migrations/*/; do
    m="$(basename "$m")"
    printf '%s\n' "$done_list" | grep -qx "$m" || echo "$m"
  done
}
migrations_sha() { (cd "$repo/packages/db/prisma/migrations" && cat */migration.sql) | sha; }
# only migrations that add things may run through these scripts
refuse_destructive() {
  local m hit
  [ "$(sql "SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL")" = "0" ] || stop "có một migration dở dang từ trước. Hãy báo lại. Chưa thay đổi gì."
  for m in $1; do
    hit="$(sed 's/--.*$//' "$repo/packages/db/prisma/migrations/$m/migration.sql" | grep -inE '^[[:space:]]*(DROP|TRUNCATE|DELETE|UPDATE)[[:space:]]|DROP[[:space:]]+(TABLE|COLUMN|SCHEMA|TYPE|CONSTRAINT)|RENAME[[:space:]]+(TO|COLUMN)|ALTER[[:space:]]+COLUMN.*TYPE' || true)"
    [ -z "$hit" ] || stop "migration $m có lệnh sửa hoặc xóa dữ liệu. Chưa thay đổi gì."
  done
}
run_migrations() {
  local out
  if ! out="$(cd "$repo/packages/db" && DATABASE_URL="$url" DIRECT_URL="$url" pnpm exec prisma migrate deploy 2>&1)"; then
    printf '%s\n' "$out" | redact | tail -20 >&2
    stop "migration lỗi. PostgreSQL hoàn tác migration bị lỗi. Hãy báo lại, đừng deploy."
  fi
  # all grants again, from the file itself and in one transaction, so that new tables are covered and nobody loses access in between
  sed -n '/^-- grants:/,$p' "$repo/packages/db/prisma/roles.sql" | PSQLRC=/dev/null psql -X -v ON_ERROR_STOP=1 -q --single-transaction 2>&1 | redact >&2 || stop "không đặt lại được quyền. Hãy báo lại, đừng deploy."
  [ "$(sql "SELECT has_table_privilege('stockai_web', 'exchange_rates', 'INSERT') AND NOT has_table_privilege('stockai_web', 'exchange_rates', 'UPDATE') AND has_table_privilege('stockai_web', 'sale_amounts', 'INSERT') AND NOT has_table_privilege('stockai_web', 'inventory_cost_entries', 'UPDATE') AND has_table_privilege('stockai_web', 'inventory_costs', 'UPDATE') AND has_table_privilege('stockai_worker', 'stores', 'SELECT') AND NOT has_table_privilege('stockai_worker', 'sale_amounts', 'SELECT') AND has_table_privilege('stockai_web', 'order_payment_entries', 'INSERT') AND NOT has_table_privilege('stockai_web', 'order_payment_entries', 'UPDATE') AND NOT has_table_privilege('stockai_web', 'stock_mismatches', 'UPDATE') AND has_table_privilege('stockai_worker', 'inventory_counts', 'SELECT') AND has_table_privilege('stockai_worker', 'stock_mismatches', 'INSERT') AND NOT has_table_privilege('stockai_worker', 'order_payment_entries', 'SELECT') AND has_table_privilege('stockai_web', 'store_budgets', 'UPDATE') AND NOT has_table_privilege('stockai_web', 'chain_events', 'UPDATE') AND NOT has_table_privilege('stockai_web', 'escrow_terms', 'DELETE') AND NOT has_table_privilege('stockai_web', 'chain_operations', 'DELETE') AND NOT has_table_privilege('stockai_worker', 'chain_operations', 'SELECT')")" = "t" ] || stop "quyền của vai trò chưa đúng. Hãy báo lại, đừng deploy."
}

# --- checksum of the content of every existing table, over the columns it has now. No content leaves the database.
checksum_plan() {
  sql "SELECT format('SELECT %L, count(*), coalesce(sum(hashtextextended(ROW(%s)::text, 0)::numeric), 0) FROM %I;', t.table_name, string_agg(format('%I', c.column_name), ',' ORDER BY c.ordinal_position), t.table_name)
         FROM information_schema.tables t JOIN information_schema.columns c USING (table_schema, table_name)
        WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE' AND t.table_name <> '_prisma_migrations' GROUP BY t.table_name ORDER BY t.table_name"
}
# one snapshot for all tables, always in UTC: the same content gives the same numbers
checksum() { { echo "SET TimeZone = 'UTC'; BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;"; cat "$1"; echo "COMMIT;"; } | PSQLRC=/dev/null psql -X -v ON_ERROR_STOP=1 -Atq; }
# names of the tables that differ (diff ends with 1 when they do, which must not end the script)
checksum_changes() { { diff "$1" "$2" || true; } | sed -n 's/^[<>] \([^|]*\)|.*/\1/p' | sort -u; }
checksum_total() { awk -F'|' '{n+=$2} END {printf "%d bảng, %d dòng", NR, n}' "$1"; }
