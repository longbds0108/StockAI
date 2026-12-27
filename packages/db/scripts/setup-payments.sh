#!/usr/bin/env bash
# Creates the database role of the payment worker (docs/deployment.md). Run it after migrate-neon.sh, from any folder:
#   bash ~/Downloads/StorkAi/packages/db/scripts/setup-payments.sh
# Asks for the owner connection string (hidden), creates stockai_payments, checks what it may do, and puts its connection
# string on the clipboard for Railway. Nothing secret is printed or written to a file. Web and worker keep their passwords.
# Running it again is safe, but sets a NEW password: the payment worker's old string then stops working.
set -euo pipefail
source "$(cd "$(dirname "$0")" && pwd)/neon-guard.sh"
read_owner_url "Dán chuỗi kết nối của tài khoản CHỦ rồi nhấn Enter (chuỗi sẽ không hiện ra):"
echo "Máy chủ trong chuỗi vừa dán: $(server_name)-..."
[ "$(sql "SELECT to_regclass('public.chain_operations') IS NOT NULL")" = t ] || stop "chưa có bảng thanh toán. Hãy chạy migrate-neon.sh trước."
printf "Gõ  yes  để tạo vai trò stockai_payments trên database này: "
read -r answer
[ "$answer" = yes ] || stop "chưa thay đổi gì."
password="$(openssl rand -hex 32)"
# the password goes through stdin, not through the process list
{ printf "\\\\set payments_password '%s'\n" "$password"; cat "$repo/packages/db/prisma/roles-payments.sql"; } | PSQLRC=/dev/null psql -X -v ON_ERROR_STOP=1 -q 2>&1 | redact >&2 || stop "không tạo được vai trò."
new_url="$(U="$url" P="$password" node -e 'const u = new URL(process.env.U); u.username = "stockai_payments"; u.password = process.env.P; process.stdout.write(u.href)')"
as_role() { (use_url "$new_url" && PSQLRC=/dev/null psql -X -Atqc "$1") >/dev/null 2>&1; }
as_role "SELECT count(*) FROM chain_operations" || stop "vai trò mới chưa kết nối được."
for q in "SELECT count(*) FROM users" "SELECT count(*) FROM documents" "SELECT count(*) FROM products" "SELECT count(*) FROM store_budgets" "DELETE FROM chain_events WHERE false" "UPDATE escrow_terms SET store_id = store_id WHERE false" "UPDATE purchase_orders SET status = status WHERE false"; do
  if as_role "$q"; then stop "vai trò mới có quyền thừa: $q"; fi
done
echo "Quyền đúng: chỉ đọc và ghi phần thanh toán."
if [ -n "$test_mode" ]; then echo "XONG (test)"; exit 0; fi
printf %s "$new_url" | pbcopy
echo "XONG. Chuỗi cho PAYMENT WORKER đã nằm trong clipboard: dán vào Railway, service payment-worker, biến DATABASE_URL."
