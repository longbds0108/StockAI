#!/usr/bin/env bash
# One-step secrets for the Railway worker (docs/deployment.md, section 4). Run it from any folder:
#   bash ~/Downloads/StorkAi/apps/worker/scripts/setup-railway.sh
# Asks for the Neon owner string and the worker's own R2 token (hidden), tests both, sets a NEW password for the role
# stockai_worker only (the web app keeps working), and stores the values in the Railway service. Nothing secret is
# printed, written to a file or passed as an argument. Safe to run again.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
source "$here/../../../packages/db/scripts/pgenv.sh"
test_mode="${SETUP_WORKER_TEST:-}" # the script's own test: a local server, local storage, a stub `railway`
project_name="${RAILWAY_PROJECT_NAME:-stockai}"
bucket="${STORAGE_BUCKET:-stockai-staging}"
stop() { echo "$1"; exit 1; }
trim() { printf %s "$1" | tr -d '[:space:]'; }

command -v railway >/dev/null || stop "Chưa cài Railway CLI. Chưa thay đổi gì."
project="$(railway list --json 2>/dev/null | NAME="$project_name" node -e '
  let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
    const hits = JSON.parse(s).filter((p) => p.name === process.env.NAME);
    if (hits.length === 1) process.stdout.write(hits[0].id);
  })' || true)"
[ -n "$project" ] || stop "Không tìm thấy đúng một project tên ${project_name} trên Railway (đã đăng nhập chưa? railway login). Chưa thay đổi gì."

echo "1/4 Dán chuỗi kết nối Neon của tài khoản CHỦ database rồi nhấn Enter (chuỗi sẽ không hiện ra):"
IFS= read -rs input; echo
url="$(printf %s "$input" | grep -oE "postgres(ql)?://[^'\" ]+" | head -1 || true)"
[ -n "$url" ] || stop "Không thấy chuỗi bắt đầu bằng postgresql:// . Chưa thay đổi gì, hãy chạy lại."
url="${url/-pooler./.}"
use_url "$url"
if [ -z "$test_mode" ]; then case "$PGHOST" in *.neon.tech) ;; *) stop "Máy chủ ${PGHOST} không phải Neon. Chưa thay đổi gì." ;; esac; fi
case "$PGUSER" in stockai_web | stockai_worker) stop "Đây là vai trò ${PGUSER}, không phải tài khoản chủ. Chưa thay đổi gì." ;; esac
[ "$(psql -Atqc "SELECT count(*) FROM pg_roles WHERE rolname = 'stockai_worker'")" = "1" ] || stop "Không kết nối được, hoặc chưa có vai trò stockai_worker. Chưa thay đổi gì."
echo "    Kết nối Neon được."

echo "2/4 Token R2 của WORKER (bucket ${bucket}):"
printf "    Endpoint (https://….r2.cloudflarestorage.com): "; IFS= read -r endpoint
printf "    Access Key ID (không hiện ra): "; IFS= read -rs key_id; echo
printf "    Secret Access Key (không hiện ra): "; IFS= read -rs secret; echo
endpoint="$(trim "$endpoint")"; key_id="$(trim "$key_id")"; secret="$(trim "$secret")"
endpoint="${endpoint%/}"; endpoint="${endpoint%/"$bucket"}"
[ -n "$endpoint" ] && [ -n "$key_id" ] && [ -n "$secret" ] || stop "Thiếu một giá trị. Chưa thay đổi gì, hãy chạy lại."
if [ -z "$test_mode" ]; then
  [ "${#key_id}" = 32 ] || stop "Access Key ID phải dài 32 ký tự, giá trị vừa dán dài ${#key_id}. Chưa thay đổi gì."
  [ "${#secret}" = 64 ] || stop "Secret Access Key phải dài 64 ký tự, giá trị vừa dán dài ${#secret} (đừng dùng ô Token value). Chưa thay đổi gì."
fi
echo "    Đang thử ghi, đọc, xóa trên bucket..."
driver=r2; [ -z "$test_mode" ] || driver=local
(cd "$here/.." && STORAGE_DRIVER="$driver" STORAGE_REGION=auto STORAGE_ENDPOINT="$endpoint" \
  STORAGE_BUCKET="$bucket" STORAGE_ACCESS_KEY="$key_id" STORAGE_SECRET_KEY="$secret" node --import tsx scripts/storage-check.ts) || code=$?
# 2 = only the signed upload failed: browsers need it, the worker does not
[ "${code:-0}" != 2 ] || echo "    Lưu ý: tải thẳng từ trình duyệt chưa đạt. Worker vẫn dùng được; hãy gửi các dòng PASS/FAIL ở trên cho Claude."
[ "${code:-0}" = 0 ] || [ "$code" = 2 ] ||
  stop "Token hoặc bucket chưa dùng được, xem dòng FAIL ở trên. Chưa thay đổi gì."

echo "3/4 Đặt mật khẩu mới cho stockai_worker (không đụng tới web)..."
worker_pw="$(openssl rand -hex 32)"
# the password goes through stdin, not through the process list
printf "\\\\set p '%s'\nALTER ROLE stockai_worker PASSWORD :'p';\n" "$worker_pw" | psql -v ON_ERROR_STOP=1 -q
worker_url="$(U="$url" P="$worker_pw" node -e '
  const u = new URL(process.env.U); u.username = "stockai_worker"; u.password = process.env.P; process.stdout.write(u.href)')"
(use_url "$worker_url" && psql -Atqc "SELECT '    worker: kết nối được, ' || count(*) || ' việc đang chờ' FROM outbox_jobs WHERE status = 'PENDING'")
if (use_url "$worker_url" && psql -Atqc "SELECT count(*) FROM users") >/dev/null 2>&1; then stop "LỖI: worker đọc được bảng users"; fi

echo "4/4 Lưu vào Railway (project ${project_name}, dịch vụ worker)..."
put() {
  printf %s "$2" | railway variable set "$1" --stdin --skip-deploys --project "$project" --environment production --service worker >/dev/null ||
    stop "Railway không nhận biến $1. Hãy chạy lại lệnh này."
  echo "    $1"
}
put DATABASE_URL "$worker_url"
put STORAGE_ENDPOINT "$endpoint"
put STORAGE_BUCKET "$bucket"
put STORAGE_ACCESS_KEY "$key_id"
put STORAGE_SECRET_KEY "$secret"
echo
echo "XONG. Không cần chép gì thêm. Nhắn cho Claude: xong worker"
