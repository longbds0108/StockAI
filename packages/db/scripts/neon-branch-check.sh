#!/usr/bin/env bash
# The whole rehearsal of a migration on a Neon BRANCH, before production (docs/evidence/M3.2-hardening.md):
#   bash ~/Downloads/StorkAi/packages/db/scripts/neon-branch-check.sh
# Refuses production. Asks for the branch's owner string (hidden) and prints no secret. It writes SYNTHETIC stores, so
# use a branch made for this and delete it afterwards. The branch must still have the released schema.
# Steps: released code writes, checksum, migration, checksum, released code, both at once, new code, application rolled
# back, new code again, independent recalculation of every cost.
set -euo pipefail
source "$(cd "$(dirname "$0")" && pwd)/neon-guard.sh"
read_owner_url "Dán chuỗi kết nối của NEON BRANCH (tài khoản CHỦ) rồi nhấn Enter (chuỗi sẽ không hiện ra):"
echo "Máy chủ trong chuỗi vừa dán: $(server_name)-..."
echo "Đang xác định đây là production hay branch (tối đa 2 phút)..."
case "$(database_kind)" in
  copy) echo "Đã xác nhận: đây là bản sao, không phải production." ;;
  live) stop "ĐÂY LÀ PRODUCTION (có ứng dụng đang dùng). Chưa thay đổi gì." ;;
  *) stop "không chứng minh được đây không phải production. Chưa thay đổi gì." ;;
esac
pending="$(pending_migrations)"
[ -n "$pending" ] || stop "branch này đã có migration mới. Hãy tạo một branch mới từ production. Chưa thay đổi gì."
refuse_destructive "$pending"
echo "Migration sẽ thử:"; printf '  %s\n' $pending
printf "Gõ  yes  để chạy kiểm tra trên branch này: "
read -r answer
case "$answer" in [Yy][Ee][Ss]) ;; *) stop "chưa thay đổi gì." ;; esac

tmp="$(mktemp -d)"; trap 'rm -rf "${tmp:?}"' EXIT
log="$tmp/log"
echo "Chuẩn bị bản ứng dụng đang chạy trên production..."
[ -n "$test_mode" ] || git -C "$repo" fetch -q origin main || stop "không tải được mã từ GitHub. Chưa thay đổi gì."
released="$(git -C "$repo" rev-parse --verify -q "${RELEASED_COMMIT:-origin/main}" || git -C "$repo" rev-parse FETCH_HEAD)"
mkdir "$tmp/released"; git -C "$repo" archive "$released" | tar -x -C "$tmp/released"
for m in $pending; do [ ! -d "$tmp/released/packages/db/prisma/migrations/$m" ] || stop "bản trên production đã có migration này. Chưa thay đổi gì."; done
rm -rf "${tmp:?}/released/apps/web/compat" # the released code may carry an older copy of these steps
cp -R "$repo/apps/web/compat" "$tmp/released/apps/web/compat"
(cd "$tmp/released" && pnpm install --prefer-offline --frozen-lockfile >"$log" 2>&1) || { redact <"$log" | tail -15; stop "không cài được bản đang chạy. Chưa thay đổi gì."; }

# 4 writers per version: from a home connection each query takes about 45 ms, and more of them would wait past the
# application's 5 second limit. The web server is next to its database.
step() { # released|new, file, description
  local dir="$repo/apps/web" t=$SECONDS
  [ "$1" = new ] || dir="$tmp/released/apps/web"
  if (cd "$dir" && COMPAT_DATABASE_URL="$url" COMPAT_STATE="$tmp/state.json" COMPAT_WRITERS=4 pnpm exec vitest run --config compat/vitest.config.ts "compat/$2" >"$tmp/$1-$2.log" 2>&1); then echo "ĐẠT  $3 ($((SECONDS - t)) giây)"
  else echo "LỖI  $3"; redact <"$tmp/$1-$2.log" | grep -vE '^$|[Vv]ite' | head -40; stop "hãy gửi lại phần chữ ở trên. Production không bị ảnh hưởng."; fi
}
# every price and cost row there at that moment, whole: rows the released code adds later are its own work, but none of these may change
finance() { sql "SELECT (SELECT count(*) || '/' || coalesce(md5(string_agg(t::text, '|' ORDER BY t.id)), '') FROM sale_amounts t WHERE t.created_at <= '$moment') || ' ' || (SELECT count(*) || '/' || coalesce(md5(string_agg(t::text, '|' ORDER BY t.id)), '') FROM inventory_cost_entries t WHERE t.created_at <= '$moment')"; }

step released 1-released "bản cũ ghi dữ liệu mẫu VND và USDC"
checksum_plan > "$tmp/plan"; checksum "$tmp/plan" > "$tmp/before"
run_migrations
checksum "$tmp/plan" > "$tmp/after"
cmp -s "$tmp/before" "$tmp/after" || { echo "Bảng có thay đổi: $(checksum_changes "$tmp/before" "$tmp/after" | tr '\n' ' ')" >&2; stop "migration đã làm thay đổi dữ liệu cũ. Production không bị ảnh hưởng."; }
echo "ĐẠT  migration giữ nguyên mọi dòng dữ liệu ($(checksum_total "$tmp/before"))"
step released 2-released-after-migration "bản cũ chạy trên database mới"
rows="$(sql "SELECT count(*) FROM inventory_movements")"
step released 3-both-at-once "hai bản cùng ghi (bản cũ)" & one=$!
step new 3-both-at-once "hai bản cùng ghi (bản mới)" & two=$!
both=0; wait $one || both=1; wait $two || both=1 # both must end before the temporary folder goes
[ "$both" = 0 ] || exit 1
[ "$(sql "SELECT count(*) FROM inventory_movements")" = $((rows + 8)) ] || stop "số lần ghi không khớp: có dòng bị mất hoặc bị trùng. Production không bị ảnh hưởng."
for v in released new; do sed -n "s/^.*COMPAT_RETRIES \([0-9]*\) of \([0-9]*\).*/      ($v: \2 lần ghi, \1 lần phải gửi lại vì khóa chéo giữa hai bản; không mất và không trùng dòng nào)/p" "$tmp/$v-3-both-at-once.log"; done
step new 4-new "bản mới: doanh thu, giá vốn, tồn kho, lợi nhuận gộp chính xác"
moment="$(sql "SELECT clock_timestamp()")"
f1="$(finance)"
step released 5-released-rolled-back "lùi về bản cũ, ứng dụng vẫn hoạt động"
[ "$f1" = "$(finance)" ] || stop "lùi bản làm thay đổi giá đã nhập. Production không bị ảnh hưởng."
echo "ĐẠT  lùi bản không mất giá bán hay giá vốn"
step new 6-new-again "lên lại bản mới, số liệu cũ còn nguyên"
python3 "$guard_dir/recheck-costs.py" || stop "tính lại độc lập không khớp. Production không bị ảnh hưởng."
echo "ĐẠT  tính lại độc lập khớp"

mkdir -p "$evidence_dir"; chmod 700 "$evidence_dir"
ok="$evidence_dir/branch-check-$(migrations_sha).ok"
{ echo "date: $(date -u +%FT%TZ)"; echo "server: PostgreSQL $(sql "SHOW server_version")"; echo "database: $(printf %s "$PGHOST/$PGDATABASE" | sha) (hash)"; echo "released commit: $released"; echo "migrations sha256: $(migrations_sha)"; echo "result: PASS"; echo "--- before and after, identical: table|rows|checksum"; cat "$tmp/before"; } > "$ok"
echo "Bằng chứng (không có dữ liệu hay mật khẩu): $ok"
echo "XONG. Tất cả đều đạt. Bây giờ bạn có thể xóa branch này trong Neon."
