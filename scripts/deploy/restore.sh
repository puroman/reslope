#!/usr/bin/env bash
# make restore FROM=backups/<timestamp>
set -euo pipefail
. "$(dirname "$BASH_SOURCE")/lib.sh"
load_deploy_env

refuse() { fail "$*"; exit 1; }
absent() { [ ! -e "$1" ] && [ ! -L "$1" ]; }
source="${1:-${FROM:-}}"
[ -n "$source" ] || refuse "Usage: make restore FROM=backups/<timestamp>"
source="$(from_root "$source")"
dump="$source/db.dump" archive="$source/files.tar.gz" manifest="$source/manifest.txt"
[ -f "$dump" ] && [ -f "$manifest" ] || refuse "The backup needs both db.dump and manifest.txt."

info "Checking the backup"
# New manifests declare the archive first, so truncation cannot make them look old.
# Older scripts wrote five settings, then either all checksums or none.
expected=none
shopt -s dotglob
for file in "$source"/*; do
  name="${file##*/}"
  [ -f "$file" ] && [ ! -L "$file" ] || refuse "Expected a regular file in the backup folder at $(printf '%q' "$name")."
  case "$name" in
    manifest.txt|db.dump|.DS_Store) ;;
    files.tar.gz) expected=files.tar.gz ;;
    *) refuse "Unexpected file in the backup folder: $(printf '%q' "$name")." ;;
  esac
done
shopt -u dotglob
# The operator may spend time at the prompt. Only consume the private copies we verify.
inputs="$(mktemp -d "$ROOT/.restore-inputs-XXXXXXXX")"
trap 'rm -rf "$inputs"' EXIT
cp "$dump" "$manifest" "$inputs/"
if [ "$expected" = files.tar.gz ]; then cp "$archive" "$inputs/"; fi
dump="$inputs/db.dump" archive="$inputs/files.tar.gz" manifest="$inputs/manifest.txt"

invalid() { refuse "Incomplete or invalid manifest.txt. Nothing was changed."; }
verify() {
  local hash
  hash="$(sha256 "$inputs/$1")" || refuse "Could not checksum $1."
  [[ "$hash" =~ ^[[:xdigit:]]{64}$ && "$2" = "sha256:$1=$hash" ]] || invalid
}
{
  IFS= read -r created || invalid
  current=""
  if [[ "$created" == archive=* ]]; then
    [ "$created" = "archive=$expected" ] || invalid
    current=yes
    IFS= read -r created || invalid
  fi
  [[ "$created" =~ ^created=[0-9]{8}-[0-9]{6}$ ]] || invalid
  IFS= read -r metadata && [[ "$metadata" =~ ^metadata=(bundled|external)$ ]] || invalid
  IFS= read -r files && [[ "$files" =~ ^files=(local|s3):.+$ ]] || invalid
  IFS= read -r public && [[ "$public" == public_url=* ]] || invalid
  IFS= read -r commit && [[ "$commit" =~ ^git=(unknown|[[:xdigit:]]+)$ ]] || invalid
  if IFS= read -r line || [ -n "$line" ]; then
    verify db.dump "$line"
    if [ "$expected" = files.tar.gz ]; then
      IFS= read -r line || invalid
      verify files.tar.gz "$line"
    fi
    if IFS= read -r line || [ -n "$line" ]; then invalid; fi
  elif [ -n "$current" ]; then invalid
  else warn "This older backup has no checksums. Only its structure can be checked."; fi
} < "$manifest"

data=""
if local_files; then
  [[ "$files" == files=local:* ]] || refuse "An S3 backup needs S3 storage."
  data="$(data_path)"
  case "$data" in /|*/.|*/..|*/) refuse "Choose a dedicated data directory." ;; esac
  if [ "$data" -ef "$ROOT" ] || [ -L "$data" ] || { [ -e "$data" ] && [ ! -d "$data" ]; }; then refuse "$data must be a dedicated directory."; fi
else
  [[ "$files" == files=s3:* && "$expected" = none ]] || refuse "A local backup needs local storage."
fi
# Inspect the running service, then pin the destructive command to that container.
if bundled_postgres; then
  postgres="$(compose ps -q postgres)"
  [ -n "$postgres" ] || refuse "Start bundled PostgreSQL with scripts/deploy/compose.sh up -d --wait postgres."
  format='{{range .Mounts}}{{if and (eq .Type "bind") (eq .Destination "/var/lib/postgresql")}}{{.Source}}{{end}}{{end}}'
  if ! mount="$(docker inspect --format "$format" "$postgres")" || [ ! -d "$mount" ] || ! [ "$mount" -ef "$(pg_data_path)" ]; then
    refuse "Cannot match the running PostgreSQL mount to POSTGRES_DATA_PATH. Check the setting and recreate postgres before restoring."
  fi
  restore_database() { docker exec -i "$postgres" pg_restore -U reslope -d reslope "$@"; }
else
  split_database_url || refuse "Use only one password in RESLOPE_DATABASE_URL."
  restore_database() { pg_tool pg_restore "$@"; }
fi
pg_client pg_restore -f /dev/null < "$dump" || refuse "db.dump is damaged. Nothing was changed."

# Never move a directory into an existing directory, even during manual recovery.
move() { absent "$2" && mv "$1" "$2"; }
show_move() { printf 'test ! -e %q && test ! -L %q && mv %q %q && ' "$2" "$2" "$1" "$2"; }
work="" phase=checking
finish() {
  local status=$?
  trap '' INT TERM HUP
  if [ "$status" -ne 0 ] && [ "$phase" = committed ]; then
    fail "The database committed. Keep the app stopped. After correcting the error, finish with:"
    printf '  '
    if [ -n "$work" ] && [ -d "$work/new" ]; then
      if ! absent "$data"; then show_move "$data" "$previous"; fi
      show_move "$work/new" "$data"
    fi
    printf '%q up -d --wait --no-build api web\n' "$ROOT/scripts/deploy/compose.sh"
  else
    if [ -n "$work" ]; then rm -rf "$work"; fi
    if [ "$phase" = loading ]; then
      fail "Database commit unconfirmed. Keep the app stopped. After correcting the error, retry with:"
      printf '  FORCE=0 %q %q\n' "$ROOT/scripts/deploy/restore.sh" "$source"
    fi
  fi
  rm -rf "$inputs"
  rmdir "$ROOT/.restore-lock"
}
lock_backup_and_restore
# A signal inside compose can leave stdout redirected to /dev/null.
trap 'finish >&2' EXIT
trap 'exit 130' INT TERM HUP

if [ -n "$data" ]; then
  work="$(mktemp -d "$data.restoring-XXXXXXXX")"
  previous="$data.before-restore-${work##*-}"
  absent "$previous" || refuse "$previous already exists."
  mkdir "$work/new"
  if [ "$expected" = files.tar.gz ]; then
    info "Unpacking the files"
    tar -C "$work/new" -xzf "$archive" || refuse "Cannot unpack files.tar.gz. Nothing was changed."
  fi
fi

check_backup "$dump" "${work:+$work/new}" || refuse "The backup could not be verified. Nothing was changed."
info "$created $metadata $commit"
if [ "${FORCE:-}" != 1 ]; then
  if [ -d "$data" ]; then info "If you continue, the current files will be kept in $previous."; fi
  warn "This replaces the database and local files."
  read -r -p "Type yes to continue: " answer || refuse "There was no answer. Nothing was changed."
  [ "$answer" = yes ] || { info "Cancelled."; exit 0; }
fi

phase=loading
info "Stopping the app"
compose stop api web >/dev/null
info "Restoring the database"
# Bash runs a pending signal trap before the next assignment. Record the client's
# result before reacting to a signal, and never infer rollback from a lost reply.
interrupted=""
trap 'interrupted=yes' INT TERM HUP
restore_database --single-transaction --clean --if-exists --no-owner < "$dump" ||
  refuse "If this database is newer than the backup, restore into an empty database and run the version named by git= in manifest.txt."
phase=committed
trap 'exit 130' INT TERM HUP
[ -z "$interrupted" ] || exit 130

if [ -n "$work" ]; then
  if ! absent "$data"; then
    move "$data" "$previous" || refuse "Could not save the current files."
    info "The previous files are in $previous."
  fi
  move "$work/new" "$data" || refuse "Could not put the restored files in place."
fi
info "Starting the app"
compose up -d --wait --no-build api web >/dev/null
ok "Restore complete"
