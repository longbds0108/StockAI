#!/usr/bin/env bash
# Tests of the safeguards in neon-guard.sh and migrate-neon.sh. Needs an empty LOCAL PostgreSQL server where it may create
# roles (never the development server):  GUARD_TEST_SERVER=postgresql://tester@127.0.0.1:55418 bash neon-guard-test.sh
# FROM_COMMIT: the released commit the database starts from (default origin/main).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; root="$(cd "$here/../../.." && pwd)"
server="${GUARD_TEST_SERVER:?}"
case "$server" in *@127.0.0.1:*|*@localhost:*) ;; *) echo "local server only"; exit 1 ;; esac
[ "$(psql "$server/postgres" -Atc "SELECT count(*) FROM pg_roles WHERE rolname LIKE 'stockai%'")" = 0 ] || { echo "stockai roles exist on this server, stopping"; exit 1; }
tmp="$(mktemp -d)"; beat=""
secret="npg_""NotARealPassword9" # made up; split so that secret scanners stay quiet
clean() {
  [ -z "$beat" ] || kill "$beat" 2>/dev/null || true
  for d in guard_test guard_base_test guard_empty_test; do psql "$server/postgres" -qc "DROP DATABASE IF EXISTS $d WITH (FORCE)" 2>/dev/null || true; done
  psql "$server/postgres" -qc "DROP ROLE IF EXISTS stockai_web" -c "DROP ROLE IF EXISTS stockai_worker" 2>/dev/null || true
  rm -rf "${tmp:?}"
}
trap clean EXIT
# a copy, so that a bad migration can be added without touching the repository
copy="$tmp/repo/packages/db"; mkdir -p "$copy"
cp -R "$root/packages/db/scripts" "$root/packages/db/prisma" "$root/packages/db/prisma.config.ts" "$root/packages/db/package.json" "$copy/"
cp "$root/package.json" "$root/pnpm-workspace.yaml" "$tmp/repo/" # the pinned pnpm version
mkdir "$copy/src"; cp "$root/packages/db/src/urls.ts" "$copy/src/"
# a folder of its own with links to single packages: nothing pnpm does here can reach the repository
mkdir "$copy/node_modules"
for p in prisma dotenv .bin; do ln -s "$(cd "$root/packages/db/node_modules/$p" && pwd -P)" "$copy/node_modules/$p"; done
migrate="$copy/scripts/migrate-neon.sh"; evidence="$tmp/repo/.data/migration-evidence-test"

# the released schema with a little SYNTHETIC data
mkdir "$tmp/old"; git -C "$root" archive "${FROM_COMMIT:-origin/main}" packages/db/prisma | tar -x -C "$tmp/old"
owner="${server/@/:$secret@}"
make_db() { psql "$server/postgres" -qc "DROP DATABASE IF EXISTS $1 WITH (FORCE)" -c "CREATE DATABASE $1 TEMPLATE ${2:-template0}" 2>/dev/null; }
make_db guard_empty_test; make_db guard_base_test
mv "$copy/prisma/migrations" "$tmp/new-migrations"; cp -R "$tmp/old/packages/db/prisma/migrations" "$copy/prisma/migrations"
(cd "$copy" && DATABASE_URL="$server/guard_base_test" DIRECT_URL="$server/guard_base_test" pnpm exec prisma migrate deploy >/dev/null)
rm -rf "${copy:?}/prisma/migrations"; mv "$tmp/new-migrations" "$copy/prisma/migrations"
psql "$server/guard_base_test" -v ON_ERROR_STOP=1 -v web_password=x -v worker_password=y -qf "$tmp/old/packages/db/prisma/roles.sql" >/dev/null
psql "$server/guard_base_test" -v ON_ERROR_STOP=1 -q <<'SQL'
INSERT INTO users (id, email, updated_at) VALUES ('00000000-0000-4000-8000-000000000001', 'synthetic@e2e.local', now());
INSERT INTO stores (id, owner_user_id, name, category, updated_at) SELECT gen_random_uuid(), '00000000-0000-4000-8000-000000000001', 'SYNTHETIC ' || i, 'GROCERY', now() FROM generate_series(1, 5) i;
INSERT INTO worker_heartbeats (worker_id, jobs, started_at, last_seen_at) VALUES ('guard-test', 'none', now(), now() - interval '1 day');
SQL

fail=0; n=0
echo '{"status":"ready","checks":{"database":"ok"},"worker":"ok"}' > "$tmp/up"; echo '' > "$tmp/down"
applied() { psql "$server/guard_test" -Atc "SELECT count(*) FROM _prisma_migrations"; }
# name, expected exit (0|1), expected text, health file, typed word, url, arguments
check() {
  local out code=0 before after; n=$((n + 1)); before="$(applied)"
  out="$(printf '%s\n%s\n' "$6" "$5" | SETUP_NEON_TEST="${NO_TEST_MODE-1}" NEON_TEST_WAIT=3 NEON_TEST_HEALTH="$tmp/$4" bash "$migrate" ${7:-} 2>&1)" || code=1
  after="$(applied)"
  if [ "$code" = "$2" ] && grep -q "$3" <<<"$out" && ! grep -q "$secret" <<<"$out" && { [ "$2" = 0 ] || [ -n "${MAY_APPLY:-}" ] || [ "$before" = "$after" ]; }; then echo "ok    $1"
  else fail=$((fail + 1)); echo "FAIL  $1 (exit $code, migrations $before -> $after)"; sed "s/$secret/***/g; s/^/      /" <<<"$out"; fi
}
reset() { make_db guard_test guard_base_test; }
heart() { ( while :; do psql "$server/guard_test" -qc "UPDATE worker_heartbeats SET last_seen_at = clock_timestamp()" 2>/dev/null || true; sleep 1; done ) & beat=$!; sleep 1; }
still() { kill "$beat"; wait "$beat" 2>/dev/null || true; beat=""; }
db="$owner/guard_test"
ok_file="$evidence/branch-check-$(cd "$copy/prisma/migrations" && cat */migration.sql | shasum -a 256 | cut -c1-16).ok"

reset
check "text without a connection string is refused" 1 "không thấy chuỗi" up yes "hello"
NO_TEST_MODE="" check "a server that is not Neon is refused" 1 "không phải Neon" up yes "$db"
check "the web role is refused" 1 "không phải tài khoản chủ" up yes "${db/tester/stockai_web}"
check "a database that was never prepared is refused" 1 "chưa được chuẩn bị" up yes "$owner/guard_empty_test"
check "production's health unknown: refused" 1 "không chứng minh được" down yes "$db"
check "--production without a passed branch check is refused" 1 "neon-branch-check.sh" up production "$db" --production
mkdir -p "$evidence"; mkdir -p "$tmp/repo/.data/migration-evidence"; touch "$evidence/unrelated.ok" "$evidence/branch-check-0000000000000000.ok"
check "--production with a proof for other migrations is refused" 1 "neon-branch-check.sh" up production "$db" --production
cp "$evidence/unrelated.ok" "$ok_file"
NO_TEST_MODE="" check "a local rehearsal is no proof for --production" 1 "neon-branch-check.sh" up production "$db" --production
rm "$ok_file"
heart
check "default on production (running heartbeat) is refused" 1 "ĐÂY LÀ PRODUCTION" up yes "$db"
still
psql "$server/guard_test" -qc "UPDATE worker_heartbeats SET last_seen_at = now() - interval '1 day'"
(PGOPTIONS="-c role=none" psql "${server/tester/stockai_web}/guard_test" -qc "SELECT pg_sleep(6)" >/dev/null) & sleep 1
check "default on production (application connected) is refused" 1 "ĐÂY LÀ PRODUCTION" up yes "$db"
wait $!
mkdir -p "$evidence"; touch "$ok_file"
check "--production on a copy is refused" 1 "đây là một bản sao" up production "$db" --production
heart
check "--production without typing the word changes nothing" 1 "chưa thay đổi gì" up yes "$db" --production
still
psql "$server/guard_test" -qc "UPDATE worker_heartbeats SET last_seen_at = now()"
check "a branch made a moment ago is accepted" 0 "Dữ liệu trước và sau giống nhau" up yes "$db"
check "running it again is safe, YES in capitals too" 0 "Không có migration mới" up YES "$db"
reset; heart
check "--production with proof and the word is accepted" 0 "Dữ liệu trước và sau giống nhau" up production "$db" --production
still
for bad in 'DROP TABLE "sessions";' 'UPDATE "stores" SET "name" = '"'x'"';' 'ALTER TABLE "stores" DROP COLUMN "name";' 'DELETE FROM "stores";' 'TRUNCATE "stores" CASCADE;'; do
  reset; mkdir "$copy/prisma/migrations/29990101000000_bad"; echo "$bad" > "$copy/prisma/migrations/29990101000000_bad/migration.sql"
  check "refused: $bad" 1 "sửa hoặc xóa dữ liệu" up yes "$db"
  rm -r "$copy/prisma/migrations/29990101000000_bad"
done
# a change that no text search would find: the checksum must
reset; mkdir "$copy/prisma/migrations/29990101000000_bad"
echo "DO \$\$ BEGIN EXECUTE 'UPD' || 'ATE stores SET name = ''changed'''; END \$\$;" > "$copy/prisma/migrations/29990101000000_bad/migration.sql"
MAY_APPLY=1 check "a hidden change of old data is found by the checksum" 1 "dữ liệu trước và sau khác nhau" up yes "$db"
rm -r "$copy/prisma/migrations/29990101000000_bad"
n=$((n + 1)); if grep -rqE "$secret|127\.0\.0\.1|postgres(ql)?://|SYNTHETIC" "$evidence"; then fail=$((fail + 1)); echo "FAIL  evidence files hold a secret or data"; else echo "ok    evidence files hold no secret, host or data ($(ls "$evidence" | wc -l | tr -d ' ') files)"; fi
echo "$((n - fail)) passed, $fail failed"
[ "$fail" = 0 ]
