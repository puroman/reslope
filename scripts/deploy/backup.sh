#!/usr/bin/env bash
# Writes backups/<timestamp>/: the database as db.dump, local files as files.tar.gz, and manifest.txt last.
# Files in an S3 bucket are not copied; the manifest names the bucket they are in.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
load_deploy_env

created="$(date +%Y%m%d-%H%M%S)"
folder="${BACKUP_DIR:-$ROOT/backups}"
target="$folder/$created"
mkdir -p "$folder"
# A backup holds share links and personal data, so only its owner may read it.
umask 077
lock_backup_and_restore
trap 'rmdir "$ROOT/.restore-lock"' EXIT
mkdir "$target"
finish() {
  rm -rf "$target/.check"
  rmdir "$ROOT/.restore-lock"
  [ -f "$target/manifest.txt" ] || fail "The backup failed. $target is incomplete and cannot be restored. Check the error above and run make backup again."
}
trap 'finish >&2' EXIT
trap 'exit 130' INT TERM HUP

size() { du -h "$1" | cut -f1; }

info "Database to $target/db.dump"
pg_tool pg_dump -Fc --no-owner > "$target/db.dump"
ok "db.dump, $(size "$target/db.dump")"

archive=none
if local_files; then
  data="$(data_path)" files="local:$(data_path)"
  if [ -d "$data" ]; then
    archive=files.tar.gz
    info "Files in $data to $target/files.tar.gz"
    # builds/ holds temporary files only.
    tar -C "$data" --exclude=./builds -czf "$target/files.tar.gz" .
    ok "files.tar.gz, $(size "$target/files.tar.gz")"
  else
    warn "$data does not exist yet, so there are no files to back up."
  fi
else
  files="s3:${RESLOPE_S3_BUCKET:-?}@$(s3_host)"
  warn "The files are in the S3 bucket ${RESLOPE_S3_BUCKET:-?} and are not in this backup. Protect the bucket with versioning or replication."
fi

check=""
if local_files; then
  check="$target/.check"
  mkdir "$check"
  if [ "$archive" != none ]; then tar -C "$check" -xzf "$target/$archive"; fi
fi
check_backup "$target/db.dump" "$check"

if bundled_postgres; then metadata=bundled; else metadata=external; fi
sums=()
for file in "$target"/*; do
  sum="$(sha256 "$file")"
  sums+=("sha256:${file##*/}=$sum")
done
commit="$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo unknown)"
printf '%s\n' "archive=$archive" "created=$created" "metadata=$metadata" "files=$files" "public_url=${RESLOPE_PUBLIC_URL:-}" "git=$commit" "${sums[@]}" > "$target/manifest.tmp"
mv "$target/manifest.tmp" "$target/manifest.txt"
ok "Backup complete: $target"
printf 'Restore it with: make restore FROM=%q\n' "$target"
