#!/usr/bin/env bash
# Logical backup of one environment (ADR-004). Uses the DIRECT connection: pg_dump needs a real session.
#   DIRECT_URL=… packages/db/scripts/backup.sh /secure/folder
# The file holds customer data: keep it encrypted, outside the repository. pg_dump must not be older than the server.
set -euo pipefail
source "$(dirname "$0")/pgenv.sh"
: "${DIRECT_URL:?set DIRECT_URL to the direct (not pooled) connection}"
dir="${1:?usage: backup.sh <folder outside the repository>}"
case "$DIRECT_URL" in *-pooler.*) echo "DIRECT_URL is a pooled host; use the one without -pooler" >&2; exit 1 ;; esac
repo="$(cd "$(dirname "$0")/../../.." && pwd)"
mkdir -p "$dir"
dir="$(cd "$dir" && pwd)"
case "$dir/" in "$repo"/*) echo "refusing to write a backup inside the repository" >&2; exit 1 ;; esac
umask 077
file="$dir/stockai-$(date -u +%Y%m%dT%H%M%SZ).dump"
use_url "$DIRECT_URL"
pg_dump --format=custom --no-owner --no-privileges --file="$file"
pg_restore --list "$file" >/dev/null
echo "$file"
