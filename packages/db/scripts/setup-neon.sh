#!/usr/bin/env bash
# One-step database setup for a hosted environment (docs/deployment.md, section 1). Run it from any folder:
#   bash ~/Downloads/StorkAi/packages/db/scripts/setup-neon.sh
# Asks for the owner connection string (hidden), applies the migrations, creates the two limited roles, checks them,
# and puts the new connection strings on the clipboard. Nothing secret is printed or written to a file.
# Running it again is safe, but sets NEW passwords: the old web and worker strings then stop working.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
source "$here/pgenv.sh"
test_mode="${SETUP_NEON_TEST:-}" # the script's own test: a local server, no clipboard
cd "$here/.."

echo "Dán chuỗi kết nối Neon của tài khoản CHỦ database rồi nhấn Enter (chuỗi sẽ không hiện ra):"
IFS= read -rs input
echo
# accepts the bare string or Neon's  psql 'postgresql://…'  snippet, pooled or not
url="$(printf %s "$input" | grep -oE "postgres(ql)?://[^'\" ]+" | head -1 || true)"
[ -n "$url" ] || { echo "Không thấy chuỗi bắt đầu bằng postgresql:// . Chưa thay đổi gì, hãy chạy lại."; exit 1; }
url="${url/-pooler./.}"
use_url "$url"
if [ -z "$test_mode" ]; then case "$PGHOST" in *.neon.tech) ;; *) echo "Máy chủ ${PGHOST} không phải Neon. Chưa thay đổi gì."; exit 1 ;; esac; fi
case "$PGUSER" in stockai_web | stockai_worker) echo "Đây là vai trò ${PGUSER}, không phải tài khoản chủ. Chưa thay đổi gì."; exit 1 ;; esac

echo "Máy chủ:  ${PGHOST}"
echo "Database: $PGDATABASE"
psql -Atqc "SELECT 1" >/dev/null || { echo "Không kết nối được. Chưa thay đổi gì."; exit 1; }
if [ "$(psql -Atqc "SELECT count(*) FROM pg_roles WHERE rolname IN ('stockai_web', 'stockai_worker')")" != "0" ]; then
  echo "Hai vai trò đã có sẵn: mật khẩu của chúng sẽ được ĐỔI MỚI."
fi
printf "Gõ  yes  để chạy migration và tạo vai trò trên database này: "
read -r answer
[ "$answer" = "yes" ] || { echo "Đã dừng. Chưa thay đổi gì."; exit 1; }

echo "1/3 Migration..."
DATABASE_URL="$url" DIRECT_URL="$url" pnpm exec prisma migrate deploy 2>&1 | grep -vE "^$|Loaded Prisma|schema loaded" | sed -E 's#://[^ ]*@#://[redacted]@#g'

echo "2/3 Vai trò stockai_web và stockai_worker..."
web_pw="$(openssl rand -hex 32)"
worker_pw="$(openssl rand -hex 32)"
# passwords go through stdin, not through the process list
{ printf "\\\\set web_password '%s'\n\\\\set worker_password '%s'\n" "$web_pw" "$worker_pw"; cat prisma/roles.sql; } | psql -v ON_ERROR_STOP=1 -q

# role, password, pooled?
make_url() {
  U="$url" R="$1" P="$2" POOLED="$3" node -e '
    const u = new URL(process.env.U); u.username = process.env.R; u.password = process.env.P;
    if (process.env.POOLED === "yes") u.hostname = u.hostname.replace(".", "-pooler.");
    process.stdout.write(u.href)'
}
pooled=yes
[ -z "$test_mode" ] || pooled=no
web_url="$(make_url stockai_web "$web_pw" "$pooled")"
worker_url="$(make_url stockai_worker "$worker_pw" no)"

echo "3/3 Kiểm tra..."
(use_url "$web_url" && psql -Atqc "SELECT 'web: kết nối được, ' || count(*) || ' cửa hàng' FROM stores")
(use_url "$worker_url" && psql -Atqc "SELECT 'worker: kết nối được, ' || count(*) || ' việc đang chờ' FROM outbox_jobs WHERE status = 'PENDING'")
if (use_url "$worker_url" && psql -Atqc "SELECT count(*) FROM users") >/dev/null 2>&1; then echo "LỖI: worker đọc được bảng users"; exit 1; fi
echo "worker: không đọc được bảng users (đúng)"

if [ -n "$test_mode" ]; then echo "XONG (test)"; exit 0; fi
printf %s "$web_url" | pbcopy
echo
echo "XONG. Chuỗi cho WEB đã nằm trong clipboard: dán vào Vercel, biến DATABASE_URL, chỉ chọn Production."
printf "Dán xong thì nhấn Enter để lấy chuỗi cho WORKER: "
read -r _
printf %s "$worker_url" | pbcopy
echo "Chuỗi cho WORKER đã nằm trong clipboard: lưu vào trình quản lý mật khẩu, dùng cho Railway sau này."
