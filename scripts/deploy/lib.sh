#!/usr/bin/env bash
# Shared by the deploy scripts and the Makefile: reads the settings, and picks the compose files they ask for.
# Works with the Bash 3.2 that macOS ships.
set -u

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ENV_FILE="${ENV_FILE:-$ROOT/.env}"

info() { printf '\033[1;34m»\033[0m %s\n' "$*"; }
ok()   { printf '\033[1;32m✓\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m!\033[0m %s\n' "$*"; }
fail() { printf '\033[1;31m✗\033[0m %s\n' "$*"; }

trim() {
  local text="${1#"${1%%[![:space:]]*}"}"
  printf '%s' "${text%"${text##*[![:space:]]}"}"
}

# The scripts must see the values the containers get, so this follows compose: the last of two equal
# keys wins, " #" starts a comment, and $$ is one $. It does not expand ${NAME}; doctor.sh warns about it.
# A variable that is already set in the environment wins over the file.
load_env() {
  local line key value own=" " quoted='^"(([^"\]|\\.)*)"[[:space:]]*(#.*)?$'
  [ -f "$ENV_FILE" ] || return 0
  while IFS= read -r line || [ -n "$line" ]; do
    line="$(trim "$line")"
    [[ "$line" =~ ^([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]] || continue
    key="${BASH_REMATCH[1]}" value="$(trim "${BASH_REMATCH[2]}")"
    if [ -n "${!key+set}" ] && [[ "$own" != *" $key "* ]]; then continue; fi
    if [[ "$value" =~ ^\'([^\']*)\'[[:space:]]*(#.*)?$ ]]; then
      value="${BASH_REMATCH[1]}"
    else
      if [[ "$value" =~ $quoted ]]; then value="${BASH_REMATCH[1]//\\\"/\"}"
      else value="$(trim "${value%% #*}")"; fi
      value="${value//\$\$/\$}"
    fi
    export "$key=$value"
    own="$own$key "
  done < "$ENV_FILE"
}

# compose gives the API the values of RESLOPE_API_ENV_FILE over those of .env.
load_deploy_env() {
  local file
  file="$(load_env; printf '%s' "${RESLOPE_API_ENV_FILE:-}")"
  if [ -n "$file" ]; then
    ENV_FILE="$(from_root "$file")" load_env
  fi
  load_env
}

# Linux has sha256sum and macOS has shasum.
sha256() {
  if command -v sha256sum >/dev/null; then sha256sum < "$1"; else shasum -a 256 < "$1"; fi | cut -d ' ' -f 1
}

from_root() {
  case "$1" in /*) printf '%s\n' "$1" ;; *) printf '%s\n' "$ROOT/${1#./}" ;; esac
}
data_path() {
  local dir="${RESLOPE_DATA_PATH:-./data}"
  while [[ "$dir" == */ && "$dir" != / ]]; do dir="${dir%/}"; done
  from_root "$dir"
}
pg_data_path() { from_root "${POSTGRES_DATA_PATH:-./pgdata}"; }
pg_image()     { printf '%s\n' "${POSTGRES_IMAGE:-postgres:18-alpine}"; }

bundled_postgres()  { [ -z "${RESLOPE_DATABASE_URL:-}" ]; }
bundled_gotenberg() { [ "${RESLOPE_WITH_GOTENBERG:-}" = on ] && [ -z "${RESLOPE_GOTENBERG_URL:-}" ]; }
bundled_pictures()  { [ "${RESLOPE_WITH_GOTENBERG:-}" = pictures ] && [ -z "${RESLOPE_GOTENBERG_URL:-}" ]; }
# Chromium takes a picture in 100 MB when it can swap. Without swap it needs real memory.
pictures_memory() {
  if [ -n "${RESLOPE_PICTURES_MEMORY:-}" ]; then printf '%s\n' "$RESLOPE_PICTURES_MEMORY"
  elif [ "$(wc -l 2>/dev/null < "${SWAPS_FILE:-/proc/swaps}" || echo 0)" -gt 1 ]; then echo 100m
  else echo 400m; fi
}
bundled_caddy()     { [ "${RESLOPE_WITH_CADDY:-}" = on ]; }
sites_on()          { [ "${RESLOPE_SITES:-}" = on ]; }
# The same choice as storageDriver in src/lib/config.ts: a named driver, or else S3 when there is a bucket.
local_files() {
  case "$(trim "${RESLOPE_STORAGE_DRIVER:-}")" in
    [Ll][Oo][Cc][Aa][Ll]) return 0 ;;
    [Ss]3) return 1 ;;
    *) [ -z "$(trim "${RESLOPE_S3_BUCKET:-}")" ] ;;
  esac
}

compose_files() {
  local files=docker-compose.yml
  if bundled_postgres; then files="$files compose/postgres.yml"; fi
  if bundled_gotenberg; then files="$files compose/gotenberg.yml"; fi
  if bundled_pictures; then files="$files compose/pictures.yml"; fi
  if bundled_caddy; then files="$files compose/caddy.yml"; fi
  if sites_on; then files="$files compose/sites.yml"; fi
  if sites_on && bundled_caddy; then files="$files compose/sites-caddy.yml"; fi
  printf '%s\n' "$files"
}

compose() {
  local file options=(--project-directory "$ROOT")
  # Only a start reads the generated files, so wrong settings never keep `make down` from working.
  case " $* " in *" up "*|*" run "*|*" create "*) if sites_on; then "$ROOT/scripts/deploy/sites-config.sh" || return 1; fi ;; esac
  for file in $(compose_files); do options+=(-f "$ROOT/$file"); done
  RESLOPE_PICTURES_MEMORY="$(pictures_memory)" docker compose "${options[@]}" "$@"
}

s3_host() {
  local pattern='^(https?://)?([^/?#@]*@)?([a-zA-Z0-9_.-]+|\[[a-fA-F0-9:]+\])(:[0-9]+)?([/?#]|$)'
  if [[ "${RESLOPE_S3_ENDPOINT:-}" =~ $pattern ]]; then
    printf '%s' "${BASH_REMATCH[3]}${BASH_REMATCH[4]}"
  else printf '?'; fi
}

# Splits RESLOPE_DATABASE_URL into PG_URL, which is safe to show or to pass as an argument, and PG_SECRET.
split_database_url() {
  local supplied=""
  PG_URL="$RESLOPE_DATABASE_URL" PG_SECRET=""
  if [[ "$PG_URL" =~ ^([a-z]+://[^:/?#]*):([^/?#]*)@(.*)$ ]]; then
    PG_URL="${BASH_REMATCH[1]}@${BASH_REMATCH[3]}" PG_SECRET="${BASH_REMATCH[2]}" supplied=yes
  fi
  if [[ "$PG_URL" =~ ^([^?]*\?)(.*\&)?password=([^\&]*)\&?(.*)$ ]]; then
    [ -z "$supplied" ] || return 1
    PG_URL="${BASH_REMATCH[1]}${BASH_REMATCH[2]}${BASH_REMATCH[4]}" PG_SECRET="${BASH_REMATCH[3]}"
  fi
  # A second password must never survive in the argument passed to Docker.
  [[ ! "$PG_URL" =~ [\?\&]password= ]] || return 1
  PG_SECRET="${PG_SECRET//\\/\\\\}"
  PG_SECRET="$(printf '%b' "${PG_SECRET//%/\\x}")"
}

# Runs a PostgreSQL client that does not connect to a database.
pg_client() {
  if bundled_postgres; then compose exec -T postgres "$@"
  else docker run --rm -i "$(pg_image)" "$@"; fi
}

# Runs a PostgreSQL client on this deployment's database. An external one is reached from the host network,
# where its address means what it means to the app. `ps` shows arguments, so the password goes in the environment.
pg_tool() {
  local tool="$1" terminal="${PG_TERMINAL:-}"; shift
  if bundled_postgres; then
    if [ -n "$terminal" ]; then compose exec postgres "$tool" -U reslope -d reslope "$@"
    else compose exec -T postgres "$tool" -U reslope -d reslope "$@"; fi
    return
  fi
  split_database_url || { fail "Use only one password in RESLOPE_DATABASE_URL." >&2; return 1; }
  PGPASSWORD="$PG_SECRET" docker run --rm -i ${terminal:+-t} --network host -e PGPASSWORD "$(pg_image)" "$tool" "$@" -d "$PG_URL"
}

lock_backup_and_restore() {
  mkdir "$ROOT/.restore-lock" && return 0
  fail "Cannot lock backup and restore. Confirm neither is running and check any interrupted restore before clearing a stale lock."
  printf 'From the checkout, run: rmdir .restore-lock\n'
  exit 1
}

# Verify the archived files against that dump, even if a purge ran while tar was reading.
check_backup() {
  pg_client pg_restore --data-only --table=sites --table=versions --table=site_data -f - < "$1" |
    bun --no-env-file "$ROOT/scripts/deploy/check-backup.mjs" "$2"
}
