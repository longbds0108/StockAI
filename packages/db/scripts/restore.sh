#!/usr/bin/env bash
# Restores a backup into an EMPTY database, then prints what it holds. Never restores over existing tables.
#   RESTORE_URL=… packages/db/scripts/restore.sh /secure/folder/stockai-….dump
# Afterwards run prisma/roles.sql on it (backups leave out roles and grants), check it, then switch the services over.
set -euo pipefail
source "$(dirname "$0")/pgenv.sh"
: "${RESTORE_URL:?set RESTORE_URL to the direct connection of an empty database}"
file="${1:?usage: restore.sh <file.dump>}"
use_url "$RESTORE_URL"
n="$(psql -Atc "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'")"
[ "$n" = "0" ] || { echo "the target database has $n tables; restore only into an empty one" >&2; exit 1; }
pg_restore --exit-on-error --no-owner --no-privileges --single-transaction --dbname="$PGDATABASE" "$file"
psql -At -F ' ' -c "SELECT 'migration', max(migration_name) FROM _prisma_migrations WHERE finished_at IS NOT NULL" \
  -c "SELECT 'stores', count(*) FROM stores" -c "SELECT 'documents', count(*) FROM documents" \
  -c "SELECT 'movements', count(*) FROM inventory_movements" -c "SELECT 'orders', count(*) FROM purchase_orders"
