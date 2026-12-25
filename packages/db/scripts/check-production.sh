#!/usr/bin/env bash
# Read-only check of the production database (docs/evidence/M3.2-hardening.md, section 9):
#   bash ~/Downloads/StorkAi/packages/db/scripts/check-production.sh
# Never asks for the owner's password or connection string. The owner runs a short text in Neon's SQL Editor that creates
# the temporary role stockai_readonly (readonly-role.sql); this script connects as that role only, and at the end the owner
# removes it (readonly-role-drop.sql). Every query runs in a READ ONLY transaction with time limits. Repairs nothing,
# applies no migration. Prints counts, versions and times; no secret and no customer data.
set -euo pipefail
source "$(cd "$(dirname "$0")" && pwd)/neon-guard.sh"
role=stockai_readonly; created=""; tmp="$(mktemp -d)"
say() { printf '%s\n' "$@"; }
wait_enter() { IFS= read -r _ || true; }
clear_clipboard() { [ -n "$test_mode" ] || printf '' | pbcopy 2>/dev/null || true; }
# the text for the SQL Editor goes through the clipboard and never to the screen: it holds the one-time password
hand_over() { if [ -n "$test_mode" ]; then cat > "${NEON_TEST_SQL:?}"; bash "${NEON_TEST_OWNER:?}"; else pbcopy; fi; }
# replaces sql() of neon-guard.sh: one READ ONLY transaction with time limits around every question
sql() {
  PSQLRC=/dev/null psql -X -v ON_ERROR_STOP=1 -Atq -c "BEGIN READ ONLY" -c "SET LOCAL statement_timeout = '30s'" -c "SET LOCAL lock_timeout = '2s'" \
    -c "SET LOCAL idle_in_transaction_session_timeout = '30s'" -c "$1" -c "ROLLBACK"
}
finish() {
  local code=$?
  trap - EXIT
  if [ -n "$created" ]; then
    hand_over < "$guard_dir/readonly-role-drop.sql" || true
    say "" "BƯỚC CUỐI: xóa vai trò chỉ đọc. Quay lại SQL Editor của Neon, xóa ô lệnh, dán (Cmd+V), bấm Run." "Xong thì quay lại đây và nhấn Enter."
    wait_enter; clear_clipboard
    if sql "SELECT 1" >/dev/null 2>&1; then
      say "CHÚ Ý: vai trò $role vẫn còn. Hãy chạy tệp readonly-role-drop.sql trong SQL Editor, hoặc chạy lại script này."; [ "$code" != 0 ] || code=1
    else say "Đã xóa: vai trò chỉ đọc không đăng nhập được nữa."; fi
  fi
  unset PGPASSWORD password
  rm -rf "${tmp:?}"
  exit "$code"
}
trap finish EXIT
[ -n "$test_mode" ] || command -v pbcopy >/dev/null || stop "script này cần máy Mac (lệnh pbcopy)."

say "CHỈ ĐỌC. Script này không cần mật khẩu của tài khoản chủ." \
  "1. Mở Neon → dự án StockAI → branch chính (production hoặc main) → nút Connect." \
  "2. Chép ĐỊA CHỈ MÁY CHỦ, dạng ep-….neon.tech, dán vào đây rồi nhấn Enter (chữ sẽ không hiện ra):"
IFS= read -rs input || true; echo
# if a whole connection string was pasted, only the address and the database name are kept
address="${input##*@}"; input=""; address="${address#*://}"; address="${address%%\?*}"; address="${address//[\'\" ]/}"
database="neondb"; case "$address" in */*) database="${address#*/}"; address="${address%%/*}" ;; esac
port=5432; case "$address" in *:*) port="${address##*:}"; address="${address%%:*}" ;; esac
address="${address/-pooler./.}"
[[ "$database" =~ ^[A-Za-z0-9_-]+$ && "$port" =~ ^[0-9]+$ ]] || stop "không đọc được địa chỉ. Chưa làm gì."
if [ -z "$test_mode" ]; then
  [[ "$address" =~ ^ep-[a-z0-9.-]+\.neon\.tech$ ]] || stop "đây không phải địa chỉ máy chủ Neon. Chưa làm gì."
  export PGSSLMODE=require PGCHANNELBINDING=require # the server must prove that it knows the password too
else
  case "$address" in 127.0.0.1 | localhost) ;; *) stop "đây không phải địa chỉ máy chủ Neon. Chưa làm gì." ;; esac
fi
password="$(openssl rand -hex 32)"
export PGHOST="$address" PGPORT="$port" PGDATABASE="$database" PGUSER="$role" PGPASSWORD="$password" PGCONNECT_TIMEOUT=20 PGAPPNAME=stockai-check
until_time="$(node -e 'console.log(new Date(Date.now() + 3600e3).toISOString())')"

created=1
{ s="$(cat "$guard_dir/readonly-role.sql")"; s="${s/__PASSWORD__/$password}"; printf '%s\n' "${s/__UNTIL__/$until_time}"; } | hand_over
say "" "3. Trong Neon, mở SQL Editor. Kiểm tra phía trên: đúng branch chính, đúng database $database." \
  "4. Dán (Cmd+V) rồi bấm Run. Đoạn lệnh tạo một vai trò CHỈ ĐỌC dùng một lần, hết hạn sau 1 giờ. Không đụng tới dữ liệu." \
  "5. Quay lại đây và nhấn Enter."
wait_enter; clear_clipboard
[ "$(sql "SELECT current_user" 2>/dev/null || true)" = "$role" ] || stop "chưa kết nối được bằng vai trò chỉ đọc. Hãy chạy lại script từ đầu."

# the role itself must be harmless; otherwise nothing else is read
wrong="$(sql "SELECT (SELECT count(*) FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication))
  + (SELECT count(*) FROM pg_auth_members WHERE member = (SELECT oid FROM pg_roles WHERE rolname = current_user))
  + (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm')
       AND (has_table_privilege(c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE') OR has_any_column_privilege(c.oid, 'INSERT, UPDATE') OR has_table_privilege(c.oid, 'SELECT')))
  + (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname IN ('users', 'accounts', 'sessions', 'suppliers', 'documents', 'audit_events')
       AND has_any_column_privilege(c.oid, 'SELECT'))
  + has_schema_privilege('public', 'CREATE')::int + (current_setting('default_transaction_read_only') <> 'on')::int")"
[ "$wrong" = 0 ] || stop "vai trò có quyền nhiều hơn mức chỉ đọc ($wrong điểm). Chưa đọc gì thêm."
say "" "Đã kết nối bằng vai trò chỉ đọc: không có quyền ghi, không đọc được người dùng, nhà cung cấp hay chứng từ."
say "Đang xác định đây là production hay branch (tối đa 2 phút)..."
case "$(database_kind)" in
  live) say "Đã xác nhận: đây là production." ;;
  copy) stop "đây là một bản sao, không phải production. Chưa đọc gì thêm." ;;
  *) stop "không chứng minh được đây là production. Chưa đọc gì thêm." ;;
esac

list="$(cd "$repo/packages/db/prisma/migrations" && for m in */; do printf '{"name":"%s","sha":"%s"}\n' "${m%/}" "$(shasum -a 256 < "$m/migration.sql" | cut -c1-64)"; done | paste -sd, -)"
PSQLRC=/dev/null psql -X -v ON_ERROR_STOP=1 -v local_migrations="[$list]" -Atq -f "$guard_dir/check-production.sql" > "$tmp/out" 2> "$tmp/err" || { redact < "$tmp/err" | tail -5 >&2; stop "không đọc được. Không có gì bị thay đổi."; }
get() { sed -n "s/^$1|//p" "$tmp/out" | head -1; }
[ "$(get read_only)" = on ] && [ "$(get end)" = 1 ] || stop "kết quả không đầy đủ. Không có gì bị thay đổi."

bad=0
line() { if [ "$1" = ok ]; then echo "ĐẠT  $2"; else bad=$((bad + 1)); echo "LỖI  $2"; fi; }
zero() { [ "$(get "$1")" = 0 ] && echo ok || echo no; }
released="$(git -C "$repo" ls-remote origin refs/heads/main 2>/dev/null | cut -f1 || true)"
echo
if [ "$(get migrations_applied)" = "$(get migrations_expected)" ] && [ "$(zero migrations_missing)$(zero migrations_unfinished)$(zero migrations_unknown)$(zero migrations_changed)" = okokokok ]; then s=ok; else s=no; fi
line $s "migration: đã chạy $(get migrations_applied)/$(get migrations_expected), thiếu $(get migrations_missing), dở dang $(get migrations_unfinished), lạ $(get migrations_unknown), khác nội dung $(get migrations_changed). Cuối cùng: $(get migration_last)"
line "$(zero objects_missing)" "bảng, cột và chỉ mục của migration mới: thiếu $(get objects_missing)"
line "$(zero triggers_missing)" "khóa chống sửa/xóa lịch sử: thiếu $(get triggers_missing)"
line "$(zero rights_wrong)" "quyền của web và worker: sai $(get rights_wrong)"
line "$(zero text_search_wrong)" "tìm kiếm không phân biệt chữ hoa/thường tiếng Việt"
v="$(get worker_version)"; age="$(get worker_age_seconds)"
if [ -n "$released" ] && [ "$v" = "$released" ]; then s=ok; else s=no; fi
line $s "worker chạy commit ${v:0:7}; main trên GitHub: ${released:0:7}"
if [ "$age" != none ] && [ "$age" -lt 120 ]; then s=ok; else s=no; fi
line $s "tín hiệu worker cách đây $age giây; $(get worker_jobs)"
line "$(zero queue_waiting_over_10_min)" "việc nền chờ quá 10 phút: $(get queue_waiting_over_10_min) (đã thất bại từ trước: $(get queue_failed))"
line "$(zero balance_mismatch)" "tồn kho khớp sổ kho: lệch $(get balance_mismatch) sản phẩm ($(get movements) dòng sổ, $(get counts) lần kiểm kê)"
line "$(zero cost_mismatch)" "giá vốn khớp lịch sử giá vốn: lệch $(get cost_mismatch) sản phẩm"
echo "TIN  cửa hàng VND: $(get stores_vnd), cửa hàng USDC: $(get stores_usdc)"
echo "TIN  lỗi điều chỉnh sau kiểm kê: $(get bug_corrections) trên $(get corrections) lần điều chỉnh; $(get bug_counted_again) lần đã được kiểm kê lại; còn $(get bug_products_open) sản phẩm cần kiểm kê lại"

mkdir -p "$evidence_dir"; chmod 700 "$evidence_dir"
file="$evidence_dir/$(date +%Y%m%d-%H%M%S)-read-only-check.txt"
{ echo "main: ${released:-unknown}"; echo "failed checks: $bad"; grep -v '^bug_product|' "$tmp/out"; } > "$file"
echo "Bằng chứng (không có dữ liệu khách hàng hay mật khẩu): $file"
if grep -q '^bug_product|' "$tmp/out"; then
  say "" "--- Phần dưới đây chỉ dành cho bạn, không cần gửi cho ai ---" "Script KHÔNG tự sửa. Mở từng sản phẩm, đếm hàng thật rồi bấm “Kiểm kê”:"
  sed -n 's#^bug_product|\([^ ]*\) \(.*\)$#  https://stockai-bay.vercel.app/app/inventory/\1  (có thể lệch, thử cộng \2)#p' "$tmp/out"
  say "--- Hết phần chỉ dành cho bạn ---"
fi
if [ "$bad" = 0 ]; then say "" "XONG. Tất cả đều đạt. Không có gì bị thay đổi."; else stop "$bad mục chưa đạt. Không có gì bị thay đổi. Hãy gửi lại các dòng ĐẠT/LỖI/TIN ở trên."; fi
