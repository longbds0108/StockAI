#!/usr/bin/env bash
# Applies new migrations to a hosted database that setup-neon.sh already prepared (docs/deployment.md, section 1).
#   bash ~/Downloads/StorkAi/packages/db/scripts/migrate-neon.sh
# Asks for the owner connection string (hidden). Changes no password: the web and worker strings keep working.
# Nothing secret is printed or written to a file. Running it again is safe.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
source "$here/pgenv.sh"
test_mode="${SETUP_NEON_TEST:-}" # the script's own test: a local server
cd "$here/.."

echo "Dán chuỗi kết nối Neon của tài khoản CHỦ database rồi nhấn Enter (chuỗi sẽ không hiện ra):"
IFS= read -rs input
echo
url="$(printf %s "$input" | grep -oE "postgres(ql)?://[^'\" ]+" | head -1 || true)"
[ -n "$url" ] || { echo "Không thấy chuỗi bắt đầu bằng postgresql:// . Chưa thay đổi gì, hãy chạy lại."; exit 1; }
url="${url/-pooler./.}"
use_url "$url"
if [ -z "$test_mode" ]; then case "$PGHOST" in *.neon.tech) ;; *) echo "Máy chủ ${PGHOST} không phải Neon. Chưa thay đổi gì."; exit 1 ;; esac; fi
case "$PGUSER" in stockai_web | stockai_worker) echo "Đây là vai trò ${PGUSER}, không phải tài khoản chủ. Chưa thay đổi gì."; exit 1 ;; esac
echo "Máy chủ:  ${PGHOST}"
echo "Database: $PGDATABASE"
psql -Atqc "SELECT 1" >/dev/null || { echo "Không kết nối được. Chưa thay đổi gì."; exit 1; }
[ "$(psql -Atqc "SELECT to_regclass('public._prisma_migrations') IS NOT NULL AND (SELECT count(*) FROM pg_roles WHERE rolname IN ('stockai_web', 'stockai_worker')) = 2")" = "t" ] || {
  echo "Database này chưa được chuẩn bị bằng setup-neon.sh. Chưa thay đổi gì."; exit 1; }

# amounts and row counts: a migration must not change them
totals() {
  psql -Atqc "SELECT (SELECT count(*) FROM stores), (SELECT count(*) || '/' || coalesce(sum(price_vnd), 0) FROM products), (SELECT count(*) || '/' || coalesce(sum(shipping_fee_vnd), 0) FROM quotes), (SELECT count(*) || '/' || coalesce(sum(total_vnd), 0) FROM purchase_orders), (SELECT count(*) FROM documents), (SELECT count(*) FROM inventory_movements)"
}
before="$(totals)"
printf "Gõ  yes  để chạy migration (không đổi mật khẩu): "
read -r answer
[ "$answer" = "yes" ] || { echo "Đã dừng. Chưa thay đổi gì."; exit 1; }

echo "1/2 Migration..."
DATABASE_URL="$url" DIRECT_URL="$url" pnpm exec prisma migrate deploy 2>&1 | grep -vE "^$|Loaded Prisma|schema loaded" | sed -E 's#://[^ ]*@#://[redacted]@#g'
# the grants of the new tables, as in prisma/roles.sql (the worker does not need them)
psql -v ON_ERROR_STOP=1 -qc "GRANT SELECT, INSERT ON exchange_rates, fx_snapshots TO stockai_web" -c "REVOKE UPDATE, DELETE ON exchange_rates, fx_snapshots FROM stockai_web"

echo "2/2 Kiểm tra..."
after="$(totals)"
[ "$before" = "$after" ] || { echo "LỖI: số liệu trước và sau khác nhau. Hãy báo lại, đừng deploy."; echo "trước: $before"; echo "sau:   $after"; exit 1; }
echo "Số dòng và tổng tiền trước và sau giống nhau."
[ "$(psql -Atqc "SELECT has_table_privilege('stockai_web', 'exchange_rates', 'INSERT') AND NOT has_table_privilege('stockai_web', 'exchange_rates', 'UPDATE') AND has_table_privilege('stockai_worker', 'stores', 'SELECT')")" = "t" ] || { echo "LỖI: quyền của vai trò chưa đúng. Hãy báo lại, đừng deploy."; exit 1; }
echo "XONG. Quyền của web và worker đúng, mật khẩu giữ nguyên."
