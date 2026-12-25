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

# M3.2 revenue and cost: refuses while people typed prices or costs; otherwise nothing else changes.
# Migrations are undone newest first, so the ADR-005 drill below undoes this one again.
finance=20261225180000_revenue_and_cost
undo_finance() { psql "$target" -v ON_ERROR_STOP=1 --single-transaction -q "$@" -f "$here/../prisma/rollback/$finance.down.sql"; }
business() { fingerprint "$target" | grep -vE '^(exchange_rates|fx_snapshots|_prisma_migrations|sale_amounts|inventory_cost_entries|inventory_costs)\|'; }
redeploy() { (cd "$here/.." && DATABASE_URL="$target" DIRECT_URL="$target" pnpm exec prisma migrate deploy >/dev/null); }
psql "$target" -v ON_ERROR_STOP=1 -q -c "INSERT INTO inventory_cost_entries (id, store_id, product_id, seq, basis, qty_delta, currency, value_delta, qty_after, value_after, reason) SELECT gen_random_uuid(), store_id, id, 999999, 'ENTERED', 0, 'VND', 1000, 1, 1000, 'drill' FROM products LIMIT 1" -c "UPDATE products SET price_since = NULL"
fingerprint "$target" > "$tmp/before"
if undo_finance 2>/dev/null; then fail "rollback dropped costs that people entered"; fi
fingerprint "$target" > "$tmp/after"
cmp -s "$tmp/before" "$tmp/after" || fail "a refused rollback changed data"
echo "PASS rollback of $finance refuses while people entered prices or costs"
business > "$tmp/before"
undo_finance -c "SET stockai.discard_amounts = 'yes'"
[ "$(psql "$target" -Atc "SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND (table_name IN ('sale_amounts', 'inventory_cost_entries', 'inventory_costs') OR column_name = 'price_since')")" = "0" ] || fail "rollback left tables or columns behind"
redeploy
business > "$tmp/after"
cmp -s "$tmp/before" "$tmp/after" || { diff "$tmp/before" "$tmp/after" | head; fail "business data changed by rollback and re-apply"; }
echo "PASS rollback of $finance and re-apply: products, sales, stock and orders unchanged"

# ADR-005: rolling back must refuse while an amount is in another currency, and lose nothing once all are VND
m=20261225120000_global_currency
undo() { psql "$target" -v ON_ERROR_STOP=1 --single-transaction -qf "$here/../prisma/rollback/$m.down.sql"; }
psql "$target" -qc "INSERT INTO products (id, store_id, sku, name, base_unit, price_vnd, price_currency, updated_at) SELECT gen_random_uuid(), id, 'DRILL-USDC', 'drill', 'can', 1250000, 'USDC', now() FROM stores LIMIT 1" -c "UPDATE products SET price_since = NULL"
business > "$tmp/before"
if undo 2>/dev/null; then fail "rollback misread USDC amounts as dong"; fi
business > "$tmp/after"
cmp -s "$tmp/before" "$tmp/after" || fail "a refused rollback changed data"
echo "PASS rollback of $m refuses amounts that are not VND"
{
  echo "SET client_min_messages = warning; BEGIN;"
  for t in products:price_currency supplier_products:currency supplier_price_history:currency quotes:currency purchase_orders:currency forecast_results:cost_currency; do
    echo "ALTER TABLE ${t%%:*} DISABLE TRIGGER USER; UPDATE ${t%%:*} SET ${t##*:} = 'VND'; ALTER TABLE ${t%%:*} ENABLE TRIGGER USER;"
  done
  # confirmed drafts are frozen by a trigger: this throwaway copy is changed around it
  echo "ALTER TABLE extraction_drafts DISABLE TRIGGER USER; UPDATE extraction_drafts SET validated_json = validated_json - 'currency' WHERE validated_json ? 'currency'; ALTER TABLE extraction_drafts ENABLE TRIGGER USER;"
  echo "UPDATE stores SET country = 'VN', locale = 'vi-VN', currency = 'VND', unit_system = 'METRIC';"
  echo "UPDATE suppliers SET country = NULL, currency = NULL, language = NULL, email = NULL, incoterm = NULL, preferred_channel = CASE WHEN preferred_channel::text = 'EMAIL' THEN 'PHONE' ELSE preferred_channel END; COMMIT;"
} | psql "$target" -v ON_ERROR_STOP=1 -q
business > "$tmp/before"
undo_finance
undo
[ "$(psql "$target" -Atc "SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND column_name IN ('price_currency', 'cost_currency')")" = "0" ] || fail "rollback left columns behind"
(cd "$here/.." && DATABASE_URL="$target" DIRECT_URL="$target" pnpm exec prisma migrate deploy >/dev/null)
business > "$tmp/after"
cmp -s "$tmp/before" "$tmp/after" || { diff "$tmp/before" "$tmp/after" | head; fail "business data changed by rollback and re-apply"; }
echo "PASS rollback of $m and re-apply: VND data unchanged"

m=20261225090000_cloud_infrastructure
psql "$target" -qc "UPDATE storage_uploads SET status = 'DELETED' WHERE status NOT IN ('COMMITTED', 'DELETED')"
fingerprint "$target" | grep -vE '^(rate_limits|storage_uploads|worker_heartbeats|_prisma_migrations|idempotency_records)\|' > "$tmp/before"
psql "$target" -v ON_ERROR_STOP=1 -qf "$here/../prisma/rollback/$m.down.sql"
[ "$(psql "$target" -Atc "SELECT count(*) FROM information_schema.tables WHERE table_name IN ('rate_limits', 'storage_uploads', 'worker_heartbeats')")" = "0" ] || fail "rollback left tables behind"
(cd "$here/.." && DATABASE_URL="$target" DIRECT_URL="$target" pnpm exec prisma migrate deploy >/dev/null)
fingerprint "$target" | grep -vE '^(rate_limits|storage_uploads|worker_heartbeats|_prisma_migrations|idempotency_records)\|' > "$tmp/after"
cmp -s "$tmp/before" "$tmp/after" || fail "business data changed by rollback and re-apply"
echo "PASS rollback of $m and re-apply: business data unchanged"
