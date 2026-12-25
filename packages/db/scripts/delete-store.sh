#!/usr/bin/env bash
# Deletes one store at its owner's written request (specification 10 and 13.2). For the operator, never for the app:
#   bash packages/db/scripts/delete-store.sh <store id> <folder for the backup>
# Give the shop its own copy first: Settings > Data and privacy > download. Asks for the owner connection string (hidden), refuses
# while money is or may be in the store's vault, makes a full backup, shows what will go, and deletes only after the store's
# exact name is typed. What stays: the accounts of the people, the public record on Arc Testnet, and older backups.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
source "$here/neon-guard.sh"
id="${1:-}"; backups="${2:-}"
grep -qE '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' <<<"$id" || stop "cần mã cửa hàng (uuid). Chưa thay đổi gì."
[ -d "$backups" ] || stop "cần một thư mục có sẵn để lưu bản sao lưu. Chưa thay đổi gì."
read_owner_url "Dán chuỗi kết nối của tài khoản CHỦ rồi nhấn Enter (chuỗi sẽ không hiện ra):"
name="$(sql "SELECT name FROM stores WHERE id = '$id'")"
[ -n "$name" ] || stop "không có cửa hàng này. Chưa thay đổi gì."
echo "Máy chủ: $(server_name)-...   Cửa hàng: $name"
money="$(sql "SELECT count(*) FROM chain_vaults v WHERE v.store_id = '$id' AND (v.state IS NULL OR coalesce((v.state->>'balance')::numeric, 1) <> 0)")"
[ "$money" = 0 ] || stop "két của cửa hàng còn tiền hoặc chưa đọc được số dư. Chủ cửa hàng rút hết và bấm 'Đọc từ chuỗi ngay' trước. Chưa thay đổi gì."
[ "$(sql "SELECT count(*) FROM chain_operations WHERE store_id = '$id' AND state IN ('SIGNING', 'SUBMITTED', 'NEEDS_REVIEW')")" = 0 ] || stop "còn giao dịch chưa có kết quả. Chưa thay đổi gì."
echo "Sẽ xoá:"
PSQLRC=/dev/null psql -X -Atq -v store="$id" -v apply=0 -f "$here/delete-store.sql" | sed 's/^/  /' || stop "không xoá được. Chưa thay đổi gì."
echo "Không thể hoàn tác, trừ khi khôi phục cả database từ bản sao lưu."
printf "Gõ đúng tên cửa hàng để xoá: "
IFS= read -r answer
[ "$answer" = "$name" ] || stop "chưa thay đổi gì."
DIRECT_URL="$url" bash "$here/backup.sh" "$backups" 2>&1 | redact || stop "chưa sao lưu được. Chưa thay đổi gì."
PSQLRC=/dev/null psql -X -Atq -v store="$id" -v apply=1 -f "$here/delete-store.sql" >/dev/null || stop "không xoá được. Chưa thay đổi gì."
[ "$(sql "SELECT count(*) FROM stores WHERE id = '$id'")" = 0 ] || stop "cửa hàng vẫn còn."
echo "XONG. Còn một việc: xoá thư mục ảnh hoá đơn của cửa hàng này trong Cloudflare R2: $id/"
