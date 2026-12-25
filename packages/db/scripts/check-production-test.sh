#!/usr/bin/env bash
# Tests of check-production.sh and its temporary read-only role. SYNTHETIC data only. Needs a LOCAL PostgreSQL server where
# it may create roles (never the development server):
#   CHECK_TEST_SERVER=postgresql://tester@127.0.0.1:55418 bash check-production-test.sh
# The server should ask stockai_readonly for its password (pg_hba.conf: scram-sha-256), as Neon does.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; root="$(cd "$here/../../.." && pwd)"
server="${CHECK_TEST_SERVER:?}"
case "$server" in *@127.0.0.1:*|*@localhost:*) ;; *) echo "local server only"; exit 1 ;; esac
[ "$(psql "$server/postgres" -Atc "SELECT count(*) FROM pg_roles WHERE rolname LIKE 'stockai%'")" = 0 ] || { echo "stockai roles exist on this server, stopping"; exit 1; }
address="${server#*@}/check_test"
db="postgresql://check_owner@$address" # like Neon's owner: owns the tables and may create roles, but is no superuser
tmp="$(mktemp -d)"; beat=""
clean() {
  [ -z "$beat" ] || kill "$beat" 2>/dev/null || true
  psql "$server/postgres" -qc "DROP DATABASE IF EXISTS check_test WITH (FORCE)" 2>/dev/null || true
  for r in stockai_readonly stockai_web stockai_worker check_owner; do psql "$server/postgres" -qc "DROP ROLE IF EXISTS $r" 2>/dev/null || true; done
  rm -rf "${tmp:?}"
}
trap clean EXIT
psql "$server/postgres" -qc "CREATE ROLE check_owner LOGIN CREATEROLE CREATEDB" -c "CREATE DATABASE check_test OWNER check_owner"
psql "$server/check_test" -qc "ALTER SCHEMA public OWNER TO check_owner"
(cd "$root/packages/db" && DATABASE_URL="$db" DIRECT_URL="$db" pnpm exec prisma migrate deploy >/dev/null)
psql "$db" -v ON_ERROR_STOP=1 -v web_password=x -v worker_password=y -qf "$root/packages/db/prisma/roles.sql"
psql "$db" -v ON_ERROR_STOP=1 -q -v version="$(git -C "$root" ls-remote origin refs/heads/main | cut -f1)" >/dev/null <<'SQL'
INSERT INTO users (id, email, updated_at) VALUES ('00000000-0000-4000-8000-000000000001', 'synthetic@e2e.local', now());
INSERT INTO stores (id, owner_user_id, name, category, updated_at) VALUES ('00000000-0000-4000-8000-0000000000aa', '00000000-0000-4000-8000-000000000001', 'SYNTHETIC', 'GROCERY', now());
INSERT INTO worker_heartbeats (worker_id, jobs, version, started_at, last_seen_at) VALUES ('t', 'ocr,forecast', :'version', now(), now());
CREATE FUNCTION pg_temp.product(n int) RETURNS uuid LANGUAGE sql AS $$ INSERT INTO products (id, store_id, name, sku, base_unit, updated_at)
  VALUES (('00000000-0000-4000-8000-00000000010' || n)::uuid, '00000000-0000-4000-8000-0000000000aa', 'SYNTHETIC ' || n, 'P' || n, 'pcs', now()) RETURNING id $$;
CREATE FUNCTION pg_temp.mv(p uuid, n int, t "MovementType", d int, after int, c uuid DEFAULT NULL) RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO inventory_movements (id, store_id, product_id, type, delta, balance_after, happened_at, source_type, source_id, corrects_id, reason, actor_id, created_at)
  VALUES (gen_random_uuid(), '00000000-0000-4000-8000-0000000000aa', p, t, d, after, now(), 'MANUAL', p || '-' || n, c, 'synthetic', '00000000-0000-4000-8000-000000000001', now() - interval '1 day' + n * interval '1 minute') RETURNING id $$;
CREATE FUNCTION pg_temp.ct(p uuid, n int, q int, e int, m uuid) RETURNS void LANGUAGE sql AS $$
  INSERT INTO inventory_counts (id, store_id, product_id, counted_qty, expected_qty, expected_version, counted_at, actor_id, movement_id, status, created_at)
  VALUES (gen_random_uuid(), '00000000-0000-4000-8000-0000000000aa', p, q, e, 1, now(), '00000000-0000-4000-8000-000000000001', m,
    (CASE WHEN m IS NULL THEN 'NO_CHANGE' ELSE 'APPLIED' END)::"CountStatus", now() - interval '1 day' + n * interval '1 minute' + interval '1 millisecond') $$;
CREATE FUNCTION pg_temp.bal(p uuid, q int) RETURNS void LANGUAGE sql AS $$ INSERT INTO inventory_balances (product_id, store_id, on_hand, version, updated_at) VALUES (p, '00000000-0000-4000-8000-0000000000aa', q, 9, now()) $$;
DO $$ DECLARE p uuid; r uuid; k uuid; BEGIN
  -- 1: the defect, still open: 30, +48, count 54, receipt reversed -> 6
  p := pg_temp.product(1); PERFORM pg_temp.mv(p, 1, 'OPENING', 30, 30); r := pg_temp.mv(p, 2, 'RECEIPT', 48, 78); k := pg_temp.mv(p, 3, 'COUNT_ADJUSTMENT', -24, 54);
  PERFORM pg_temp.ct(p, 3, 54, 78, k); PERFORM pg_temp.mv(p, 4, 'CORRECTION', -48, 6, r); PERFORM pg_temp.bal(p, 6);
  -- 2: the defect, repaired by a later count
  p := pg_temp.product(2); PERFORM pg_temp.mv(p, 1, 'OPENING', 30, 30); r := pg_temp.mv(p, 2, 'RECEIPT', 48, 78); k := pg_temp.mv(p, 3, 'COUNT_ADJUSTMENT', -24, 54);
  PERFORM pg_temp.ct(p, 3, 54, 78, k); PERFORM pg_temp.mv(p, 4, 'CORRECTION', -48, 6, r); k := pg_temp.mv(p, 5, 'COUNT_ADJUSTMENT', 48, 54); PERFORM pg_temp.ct(p, 5, 54, 6, k); PERFORM pg_temp.bal(p, 54);
  -- 3: correct: reversed before the count
  p := pg_temp.product(3); PERFORM pg_temp.mv(p, 1, 'OPENING', 30, 30); r := pg_temp.mv(p, 2, 'RECEIPT', 48, 78); PERFORM pg_temp.mv(p, 3, 'CORRECTION', -48, 30, r);
  PERFORM pg_temp.ct(p, 4, 30, 30, NULL); PERFORM pg_temp.bal(p, 30);
  -- 4: correct: the count itself was reversed
  p := pg_temp.product(4); PERFORM pg_temp.mv(p, 1, 'OPENING', 30, 30); k := pg_temp.mv(p, 2, 'COUNT_ADJUSTMENT', -24, 6); PERFORM pg_temp.ct(p, 2, 6, 30, k);
  PERFORM pg_temp.mv(p, 3, 'CORRECTION', 24, 30, k); PERFORM pg_temp.bal(p, 30);
END $$;
SQL

# stands for the owner and the SQL Editor: runs what the script hands over, the first time with $EXTRA
cat > "$tmp/owner.sh" <<E
cat "$tmp/sql" >> "$tmp/all-sql"
psql "$db" -v ON_ERROR_STOP=1 -qf "$tmp/sql" 2>/dev/null || exit 1
if grep -q "CREATE ROLE" "$tmp/sql" && [ -n "\${EXTRA:-}" ]; then psql "$db" -qc "\$EXTRA"; fi
E
echo '{"status":"ready","checks":{"database":"ok"},"worker":"ok"}' > "$tmp/up"; echo '' > "$tmp/down"
heart() { ( while :; do psql "$db" -qc "UPDATE worker_heartbeats SET last_seen_at = clock_timestamp()" 2>/dev/null || true; sleep 1; done ) & beat=$!; sleep 1; }
still() { kill "$beat"; wait "$beat" 2>/dev/null || true; beat=""; }
content() { psql "$db" -Atc "SELECT format('SELECT %L, count(*), sum(hashtextextended(t::text, 0)::numeric) FROM %I t;', tablename, tablename) FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'worker_heartbeats' ORDER BY 1" | psql "$db" -At; }
roles_left() { psql "$db" -Atc "SELECT count(*) FROM pg_roles WHERE rolname = 'stockai_readonly'"; }
fail=0; n=0; out=""
result() { n=$((n + 1)); if [ "$2" = yes ]; then echo "ok    $1"; else fail=$((fail + 1)); echo "FAIL  $1"; sed 's/^/      /' <<<"$out"; fi; }
# name, expected exit, expected text, health file, typed address. Always: no password on the screen, same content, role gone
check() {
  local code=0 before pw ok=yes; before="$(content)"; : > "$tmp/all-sql"
  out="$(printf '%s\n\n\n' "$5" | SETUP_NEON_TEST="${NO_TEST_MODE-1}" NEON_TEST_WAIT=3 NEON_TEST_HEALTH="$tmp/$4" NEON_TEST_SQL="$tmp/sql" NEON_TEST_OWNER="$tmp/owner.sh" bash "$here/check-production.sh" 2>&1)" || code=1
  pw="$(sed -n "s/.*PASSWORD '\([0-9a-f]*\)'.*/\1/p" "$tmp/all-sql" | head -1)"
  [ "$code" = "$2" ] && grep -q "$3" <<<"$out" || ok=no
  if grep -qE "synthetic@|SYNTHETIC|npg_|postgres(ql)?://" <<<"$out"; then ok=no; fi
  if [ -n "$pw" ] && grep -q "$pw" <<<"$out"; then ok=no; fi
  [ "$before" = "$(content)" ] || ok=no
  [ "$(roles_left)" = 0 ] || ok=no
  result "$1" "$ok"
}
secret="npg_""NotARealPassword9" # made up; split so that secret scanners stay quiet
heart
NO_TEST_MODE="" check "an address that is not Neon is refused" 1 "không phải địa chỉ máy chủ Neon" up "$address"
check "text that is not an address is refused" 1 "không phải địa chỉ" up "hello"
check "production is read and every check passes" 0 "XONG. Tất cả đều đạt" up "$address"
result "  the open defect is named, the repaired one counted, the two correct cases ignored" "$(grep -q "2 trên 4 lần điều chỉnh; 1 lần đã được kiểm kê lại; còn 1 sản phẩm" <<<"$out" && [ "$(grep -c "app/inventory/00000000" <<<"$out")" = 1 ] && grep -q "000000000101 .*thử cộng +48" <<<"$out" && echo yes)"
file="$(sed -n 's/^Bằng chứng.*: //p' <<<"$out")"
result "  the evidence file holds no product, host, password or name" "$([ -s "$file" ] && ! grep -qE "00000000-|127\.0\.0\.1|npg_|SYNTHETIC|@|[0-9a-f]{64}" "$file" && echo yes)"
check "a whole connection string: only address and name are kept" 0 "XONG. Tất cả đều đạt" up "postgresql://someone:$secret@$address?sslmode=require"
export EXTRA
EXTRA="GRANT UPDATE ON stores TO stockai_readonly" check "a role that may write a table is refused" 1 "nhiều hơn mức chỉ đọc" up "$address"
EXTRA="GRANT INSERT (id) ON inventory_movements TO stockai_readonly" check "a role that may write one column is refused" 1 "nhiều hơn mức chỉ đọc" up "$address"
EXTRA="GRANT SELECT (email) ON users TO stockai_readonly" check "a role that may read e-mail addresses is refused" 1 "nhiều hơn mức chỉ đọc" up "$address"
EXTRA="GRANT stockai_web TO stockai_readonly" check "a role that belongs to another role is refused" 1 "nhiều hơn mức chỉ đọc" up "$address"
EXTRA="ALTER ROLE stockai_readonly RESET default_transaction_read_only" check "a role without the read-only setting is refused" 1 "nhiều hơn mức chỉ đọc" up "$address"
EXTRA="ALTER ROLE stockai_readonly PASSWORD 'other'" check "a wrong password is refused" 1 "chưa kết nối được" up "$address"
EXTRA=""

# the role on its own, without the script's transactions
openssl rand -hex 32 > "$tmp/pw"
sed "s/__PASSWORD__/$(cat "$tmp/pw")/; s/__UNTIL__/2999-01-01/" "$here/readonly-role.sql" | psql "$db" -v ON_ERROR_STOP=1 -q
as_role() { PGPASSWORD="$(cat "$tmp/pw")" psql "postgresql://stockai_readonly@$address" -v ON_ERROR_STOP=1 -Atq "$@" 2>&1; }
# name, expected message, psql arguments
refused() { local ok=no; if ! out="$(as_role "${@:3}")" && grep -qE "$2" <<<"$out"; then ok=yes; fi; result "$1" "$ok"; }
refused "a write is refused as read-only" "read-only transaction" -c "CREATE TABLE x (a int)"
off="SET default_transaction_read_only = off"
for q in "UPDATE stores SET currency = 'USD'" "DELETE FROM inventory_movements" "INSERT INTO inventory_counts DEFAULT VALUES" "TRUNCATE outbox_jobs" "CREATE TABLE x (a int)" \
  "SELECT email FROM users" "SELECT name FROM stores" "SELECT reason FROM inventory_movements" "SELECT * FROM suppliers" "SELECT payload FROM outbox_jobs" "SET ROLE stockai_web"; do
  refused "refused even with the setting off: $q" "permission denied" -c "$off" -c "$q"
done
refused "a long query is stopped" "statement timeout" -c "SET statement_timeout = '200ms'" -c "SELECT pg_sleep(5)"
result "  its own limits are set" "$([ "$(as_role -c "SELECT current_setting('statement_timeout') || current_setting('lock_timeout') || current_setting('idle_in_transaction_session_timeout')")" = 30s2s30s ] && echo yes)"
psql "$db" -v ON_ERROR_STOP=1 -qf "$here/readonly-role-drop.sql"
result "  the removal text removes it" "$([ "$(roles_left)" = 0 ] && echo yes)"

psql "$db" -qc "UPDATE inventory_balances SET on_hand = 99 WHERE on_hand = 54" -c "UPDATE _prisma_migrations SET checksum = 'x' WHERE migration_name LIKE '%init'" -c "GRANT UPDATE ON inventory_movements TO stockai_web"
check "damage is found: three checks fail" 1 "3 mục chưa đạt" up "$address"
still; psql "$db" -qc "UPDATE worker_heartbeats SET last_seen_at = now() - interval '1 day'"
check "a copy is refused" 1 "đây là một bản sao" up "$address"
check "production's health unknown: refused" 1 "không chứng minh được" down "$address"
echo "$((n - fail)) passed, $fail failed"
[ "$fail" = 0 ]
