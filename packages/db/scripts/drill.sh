#!/usr/bin/env bash
# Backup, restore and migration-rollback drill on throwaway databases (names contain "test").
#   DRILL_SOURCE_URL=postgresql://<user>@localhost:5432/stockai_test packages/db/scripts/drill.sh   (Prisma needs the user name in it)
set -euo pipefail
src="${DRILL_SOURCE_URL:?a TEST database with data in it}"
case "$src" in *test*) ;; *) echo "the source must be a test database" >&2; exit 1 ;; esac
here="$(cd "$(dirname "$0")" && pwd)"
base="${src%/*}"
target="$base/stockai_restore_test"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"; psql "$base/postgres" -qc "DROP DATABASE IF EXISTS stockai_restore_test WITH (FORCE)"' EXIT
psql "$base/postgres" -qc "DROP DATABASE IF EXISTS stockai_restore_test WITH (FORCE)" -c "CREATE DATABASE stockai_restore_test"
# exact content of every table: each value with its column's name. The order of rows does not count, nor the order of columns:
# a column that a rollback removed comes back as the last one.
fingerprint() {
  psql "$1" -Atc "SELECT format('SELECT %L, count(*), coalesce(sum(hashtextextended((to_jsonb(t) - ''{${2:-}}''::text[])::text, 0)::numeric), 0) FROM %I t;', table_name, table_name) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1" | psql "$1" -At
}
fail() { echo "FAIL $1"; exit 1; }

file="$(DIRECT_URL="$src" "$here/backup.sh" "$tmp")"
RESTORE_URL="$target" "$here/restore.sh" "$file"
fingerprint "$src" > "$tmp/a"; fingerprint "$target" > "$tmp/b"
cmp -s "$tmp/a" "$tmp/b" || { diff "$tmp/a" "$tmp/b" | head; fail "restored content differs"; }
echo "PASS restore: $(wc -l < "$tmp/a" | tr -d ' ') tables identical, $(awk -F'|' '{s+=$2} END {print s}' "$tmp/a") rows"
if RESTORE_URL="$target" "$here/restore.sh" "$file" 2>/dev/null; then fail "restored over existing tables"; else echo "PASS restore refuses a database that is not empty"; fi

# Invitations to a store. The newest migration: only its own table goes, and who accepted stays a member.
invites=20270101090000_store_invitations
besides_invites() { fingerprint "$target" | grep -vE '^(store_invitations|_prisma_migrations)\|'; }
besides_invites > "$tmp/before"
psql "$target" -v ON_ERROR_STOP=1 --single-transaction -q -f "$here/../prisma/rollback/$invites.down.sql"
[ "$(psql "$target" -Atc "SELECT to_regclass('public.store_invitations') IS NULL")" = "t" ] || fail "rollback left the table behind"
(cd "$here/.." && DATABASE_URL="$target" DIRECT_URL="$target" pnpm exec prisma migrate deploy >/dev/null)
besides_invites > "$tmp/after"
cmp -s "$tmp/before" "$tmp/after" || { diff "$tmp/before" "$tmp/after" | head; fail "other data changed by rollback and re-apply"; }
echo "PASS rollback of $invites and re-apply: everything else unchanged"

# Links for the resolver: only its own table goes.
links=20261231090000_resolver_links
undo_links() { psql "$target" -v ON_ERROR_STOP=1 --single-transaction -q -f "$here/../prisma/rollback/$links.down.sql"; }
besides_links() { fingerprint "$target" | grep -vE '^(resolver_links|_prisma_migrations)\|'; }
besides_links > "$tmp/before"
undo_links
[ "$(psql "$target" -Atc "SELECT to_regclass('public.resolver_links') IS NULL")" = "t" ] || fail "rollback left the table behind"
(cd "$here/.." && DATABASE_URL="$target" DIRECT_URL="$target" pnpm exec prisma migrate deploy >/dev/null)
besides_links > "$tmp/after"
cmp -s "$tmp/before" "$tmp/after" || { diff "$tmp/before" "$tmp/after" | head; fail "other data changed by rollback and re-apply"; }
echo "PASS rollback of $links and re-apply: everything else unchanged"
undo_links

# Owner wallet by email. Undone next: refuses while a store has such a wallet.
email=20261226150000_email_wallet
undo_email() { psql "$target" -v ON_ERROR_STOP=1 --single-transaction -q -f "$here/../prisma/rollback/$email.down.sql"; }
others() { fingerprint "$target" circle_challenge_id | grep -vE '^(owner_wallets|resolver_links|_prisma_migrations)\|'; }
psql "$target" -v ON_ERROR_STOP=1 -qc "INSERT INTO owner_wallets (id, store_id, user_id, circle_wallet_id, address, chain_id, account_type, updated_at) SELECT gen_random_uuid(), m.store_id, m.user_id, 'drill', '0x' || repeat('9', 40), 5042002, 'EOA', now() FROM memberships m WHERE m.role = 'OWNER' AND NOT EXISTS (SELECT 1 FROM owner_wallets w WHERE w.store_id = m.store_id) LIMIT 1"
fingerprint "$target" > "$tmp/before"
if undo_email 2>/dev/null; then fail "rollback dropped an owner wallet"; fi
fingerprint "$target" > "$tmp/after"
cmp -s "$tmp/before" "$tmp/after" || fail "a refused rollback changed data"
echo "PASS rollback of $email refuses while a store has an owner wallet"
psql "$target" -v ON_ERROR_STOP=1 -c "SET client_min_messages = warning" -qc "TRUNCATE owner_wallets"
others > "$tmp/before"
undo_email
[ "$(psql "$target" -Atc "SELECT to_regclass('public.owner_wallets') IS NULL")" = "t" ] || fail "rollback left the table behind"
(cd "$here/.." && DATABASE_URL="$target" DIRECT_URL="$target" pnpm exec prisma migrate deploy >/dev/null)
others > "$tmp/after"
cmp -s "$tmp/before" "$tmp/after" || { diff "$tmp/before" "$tmp/after" | head; fail "other data changed by rollback and re-apply"; }
echo "PASS rollback of $email and re-apply: everything else unchanged"

# USDC, budget and chain. Migrations are undone newest first: refuses while a store has a vault; otherwise only what it added goes.
usdc=20261226120000_usdc_budget_chain
undo_links
undo_email
undo_usdc() { psql "$target" -v ON_ERROR_STOP=1 --single-transaction -q -f "$here/../prisma/rollback/$usdc.down.sql"; }
added=circle_challenge_id,source,source_document_id,stale_count_hours,signed_message,signature,allowed_on_chain,recovery_address,recovery_registered_at,recovery_tested_at
older() { fingerprint "$target" "$added" | grep -vE '^(owner_wallets|resolver_links|chain_operations|chain_events|escrow_orders|escrow_terms|chain_vaults|supplier_wallet_requests|store_budgets|supplier_change_requests|sessions|_prisma_migrations)\|'; }
psql "$target" -v ON_ERROR_STOP=1 -qc "INSERT INTO chain_vaults (id, store_id, chain_id, address, factory, owner, executor, resolver, deployment_tx, deploy_block, next_block) SELECT gen_random_uuid(), id, 5042002, '0x' || repeat('a', 40), '0x' || repeat('b', 40), '0x' || repeat('c', 40), '0x' || repeat('d', 40), '0x' || repeat('e', 40), '0x' || repeat('0', 64), 1, 1 FROM stores s WHERE NOT EXISTS (SELECT 1 FROM chain_vaults v WHERE v.store_id = s.id) LIMIT 1"
fingerprint "$target" > "$tmp/before"
if undo_usdc 2>/dev/null; then fail "rollback dropped a vault"; fi
fingerprint "$target" > "$tmp/after"
cmp -s "$tmp/before" "$tmp/after" || fail "a refused rollback changed data"
echo "PASS rollback of $usdc refuses while a store has a vault"
psql "$target" -v ON_ERROR_STOP=1 -c "SET client_min_messages = warning" -qc "TRUNCATE chain_operations, chain_events, escrow_orders, escrow_terms, chain_vaults, supplier_change_requests"
older > "$tmp/before"
undo_usdc
[ "$(psql "$target" -Atc "SELECT to_regclass('public.chain_vaults') IS NULL")" = "t" ] || fail "rollback left tables behind"
(cd "$here/.." && DATABASE_URL="$target" DIRECT_URL="$target" pnpm exec prisma migrate deploy >/dev/null)
older > "$tmp/after"
cmp -s "$tmp/before" "$tmp/after" || { diff "$tmp/before" "$tmp/after" | head; fail "older data changed by rollback and re-apply"; }
echo "PASS rollback of $usdc and re-apply: older data unchanged"

# P0 payments and stock check: refuses while people recorded payments; otherwise only its own two tables go.
p0=20261226090000_p0_payments_reconciliation
undo_p0() { psql "$target" -v ON_ERROR_STOP=1 --single-transaction -q "$@" -f "$here/../prisma/rollback/$p0.down.sql"; }
rest() { fingerprint "$target" | grep -vE '^(order_payment_entries|stock_mismatches|outbox_jobs|_prisma_migrations)\|'; }
[ "$(psql "$target" -Atc "SELECT count(*) > 0 FROM order_payment_entries")" = "t" ] || fail "the source has no recorded payment to test the refusal with (run the web tests first)"
fingerprint "$target" > "$tmp/before"
if undo_p0 2>/dev/null; then fail "rollback dropped payments that people recorded"; fi
fingerprint "$target" > "$tmp/after"
cmp -s "$tmp/before" "$tmp/after" || fail "a refused rollback changed data"
echo "PASS rollback of $p0 refuses while payments are recorded"
rest > "$tmp/before"
undo_p0 -c "SET stockai.discard_payments = 'yes'"
[ "$(psql "$target" -Atc "SELECT count(*) FROM information_schema.tables WHERE table_name IN ('order_payment_entries', 'stock_mismatches')")" = "0" ] || fail "rollback left tables behind"
(cd "$here/.." && DATABASE_URL="$target" DIRECT_URL="$target" pnpm exec prisma migrate deploy >/dev/null)
rest > "$tmp/after"
cmp -s "$tmp/before" "$tmp/after" || { diff "$tmp/before" "$tmp/after" | head; fail "business data changed by rollback and re-apply"; }
echo "PASS rollback of $p0 and re-apply: everything else unchanged"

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
