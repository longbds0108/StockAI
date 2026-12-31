#!/usr/bin/env bash
# Applies new migrations to a hosted database that setup-neon.sh already prepared (docs/deployment.md, section 1).
#   bash ~/Downloads/StorkAi/packages/db/scripts/migrate-neon.sh                a Neon branch (default); refuses production
#   bash ~/Downloads/StorkAi/packages/db/scripts/migrate-neon.sh --production   production; needs a passed neon-branch-check.sh
# Asks for the owner connection string (hidden). Changes no password. Nothing secret is printed or written to a file.
# Only migrations that add things are accepted. Running it again is safe.
set -euo pipefail
source "$(cd "$(dirname "$0")" && pwd)/neon-guard.sh"
target=branch
case "${1:-}" in "") ;; --production) target=production ;; *) stop "chỉ nhận --production hoặc không có gì." ;; esac

if [ "$target" = production ]; then
  [ -f "$evidence_dir/branch-check-$(migrations_sha).ok" ] || stop "chưa có lần kiểm tra Neon branch nào đạt cho đúng bộ migration này. Hãy chạy neon-branch-check.sh trước."
  read_owner_url "PRODUCTION: dán chuỗi kết nối của tài khoản CHỦ rồi nhấn Enter (chuỗi sẽ không hiện ra):"
else
  read_owner_url "Dán chuỗi kết nối của NEON BRANCH (tài khoản CHỦ) rồi nhấn Enter (chuỗi sẽ không hiện ra):"
fi
echo "Máy chủ trong chuỗi vừa dán: $(server_name)-..."
echo "Đang xác định đây là production hay branch (tối đa 2 phút)..."
kind="$(database_kind)"
case "$target/$kind" in
  branch/copy) echo "Đã xác nhận: đây là bản sao, không phải production." ;;
  branch/live) stop "ĐÂY LÀ PRODUCTION (có ứng dụng đang dùng). Chưa thay đổi gì." ;;
  production/live) echo "Đã xác nhận: đây là production." ;;
  production/copy) stop "bạn chọn --production nhưng đây là một bản sao. Chưa thay đổi gì." ;;
  *) stop "không chứng minh được đây là production hay branch. Chưa thay đổi gì." ;;
esac

# The payment worker goes on reading the chain while production is migrated and notes how far it has read
# (packages/chain/src/db.ts). Only these columns are left out, and only there: amounts, states, limits and addresses of the
# same rows are still compared. A Neon branch stands still, so neon-branch-check.sh compares every column.
sync_columns="chain_vaults.next_block chain_vaults.synced_block chain_vaults.synced_at escrow_orders.block_number escrow_orders.updated_at"
without_sync_columns() {
  local c edit=()
  # NULL in place of the column's name. A column that is not found stays compared.
  for c in $sync_columns; do edit+=(-e "/ FROM ${c%.*};\$/s/([(,])${c#*.}([,)])/\\1NULL\\2/"); done
  sed -E "${edit[@]}"
}

pending="$(pending_migrations)"
refuse_destructive "$pending"
if [ -z "$pending" ]; then echo "Không có migration mới; chỉ kiểm tra lại quyền."; else echo "Migration sẽ chạy:"; printf '  %s\n' $pending; fi
word=yes; [ "$target" = branch ] || word=production
printf "Gõ  %s  để tiếp tục (không đổi mật khẩu): " "$word"
read -r answer
[ "$target" = production ] || case "$answer" in [Yy][Ee][Ss]) answer=yes ;; esac # production: exactly the word
[ "$answer" = "$word" ] || stop "chưa thay đổi gì."

tmp="$(mktemp -d)"; trap 'rm -rf "${tmp:?}"' EXIT
echo "1/3 Checksum trước..."
checksum_plan > "$tmp/plan"
if [ "$target" = production ]; then without_sync_columns < "$tmp/plan" > "$tmp/live"; mv "$tmp/live" "$tmp/plan"; fi
checksum "$tmp/plan" > "$tmp/before"
echo "2/3 Migration..."
run_migrations
echo "3/3 Checksum sau..."
checksum "$tmp/plan" > "$tmp/after"
result=GIONG
if ! cmp -s "$tmp/before" "$tmp/after"; then
  changed="$(checksum_changes "$tmp/before" "$tmp/after")"
  if [ "$target" = production ]; then
    # production is in use: these tables change by themselves
    changed="$(printf '%s\n' "$changed" | grep -vxE 'worker_heartbeats|outbox_jobs|sessions|verification_tokens|rate_limits|idempotency_records|audit_events|storage_uploads|forecast_runs|forecast_results|exchange_rates' || true)"
  fi
  [ -z "$changed" ] || result=KHAC
fi
mkdir -p "$evidence_dir"; chmod 700 "$evidence_dir"
file="$evidence_dir/$(date +%Y%m%d-%H%M%S)-$target.txt"
{ echo "date: $(date -u +%FT%TZ)"; echo "target: $target"; echo "database: $(printf %s "$PGHOST/$PGDATABASE" | sha) (hash)"; echo "migrations sha256: $(migrations_sha)"; echo "applied: ${pending:-none}" | tr '\n' ' '; echo; echo "result: $result"; [ "$target" = branch ] || echo "not compared: $sync_columns"; echo "--- before: table|rows|checksum"; cat "$tmp/before"; echo "--- after"; cat "$tmp/after"; } > "$file"
echo "Bằng chứng (không có dữ liệu hay mật khẩu): $file"
[ "$result" = GIONG ] || { echo "Bảng có thay đổi: "$changed >&2; stop "dữ liệu trước và sau khác nhau. Có thể có người đang dùng app, hoặc là lỗi. Hãy báo lại, đừng deploy."; }
echo "Dữ liệu trước và sau giống nhau: $(checksum_total "$tmp/before")."
echo "XONG. Quyền của web và worker đúng, mật khẩu giữ nguyên."
