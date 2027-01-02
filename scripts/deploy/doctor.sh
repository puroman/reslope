#!/usr/bin/env bash
# Checks the settings before `make up`, for mistakes that would only show once the containers run.
# Exits 1 when there is an error. Warnings do not stop the start. No message shows a password or a token.
#   doctor.sh --standalone-web    checks only the settings of a separately deployed web app
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

errors=0 warnings=0
error()   { fail "$*"; errors=$((errors + 1)); }
caution() { warn "$*"; warnings=$((warnings + 1)); }

check_web() {
  command -v bun >/dev/null 2>&1 || { fail "The web check needs Bun 1.5 or newer."; return 1; }
  bun --no-env-file - "$ROOT/apps/web/src/config.ts" <<'JS' || return 1
if (!Bun.semver.satisfies(Bun.version, ">=1.5.0")) fail("The web check needs Bun 1.5 or newer.");
else try {
  const web = await import(process.argv[2]);
  web.readWebApiBaseUrl();
  web.readWebPublicBase();
} catch ({ message }) { fail(message); }
function fail(message) { console.error(message); process.exitCode = 1; }
JS
  ok "web app settings"
}

if [ "${1:-}" = --standalone-web ]; then
  load_deploy_env
  check_web
  exit
fi

# ---- values ---------------------------------------------------------------------------------

is_number() { [[ "$1" =~ ^[0-9]+$ ]]; }
# Bash reads 08 as octal and cannot hold more than 18 digits, so compare without leading zeros.
within() {
  local digits="${1#"${1%%[!0]*}"}"
  digits="${digits:-0}"
  [ "${#digits}" -le 16 ] && [ "$digits" -ge "$2" ] && [ "$digits" -le "$3" ]
}
# one_of NAME value...  An empty setting is fine.
one_of() {
  local name="$1" value="${!1:-}" allowed; shift
  [ -n "$value" ] || return 0
  for allowed in "$@"; do [ "$value" != "$allowed" ] || return 0; done
  error "$name=$value is not valid. Use one of: $*. Or leave it empty."
}
# in_range NAME low high  Text that is not a number is reported by numbers.
in_range() {
  local value="${!1:-}"
  if is_number "$value" && ! within "$value" "$2" "$3"; then error "$1 must be between $2 and $3."; fi
}
numbers() {
  local name
  for name in "$@"; do
    if [ -n "${!name:-}" ] && ! is_number "${!name}"; then
      error "$name=${!name} is not a whole number. A size is a number of bytes, so 50MB does not work."
    fi
  done
}
# The server ignores these values when they are malformed and uses its default.
positive() {
  local name value
  for name in "$@"; do
    value="$(trim "${!name:-}")"
    [ -n "$value" ] || continue
    if ! is_number "$value" || ! within "$value" 1 9007199254740991; then error "$name must be a whole number from 1 to 9007199254740991."; fi
  done
}

# ---- checks ---------------------------------------------------------------------------------

check_docker() {
  local version major minor
  if ! command -v docker >/dev/null 2>&1; then error "docker is not installed, or not on PATH."
  elif ! docker info >/dev/null 2>&1; then error "The docker daemon does not answer. It may be stopped, or this user may not use it."
  else ok "docker $(docker version --format '{{.Server.Version}}' 2>/dev/null)"; fi

  if ! version="$(docker compose version --short 2>/dev/null)"; then error "docker compose is missing. Install the compose plugin."; return; fi
  IFS=. read -r major minor _ <<< "${version#v}"
  if [ "${major:-0}" -gt 2 ] || { [ "${major:-0}" -eq 2 ] && [ "${minor:-0}" -ge 24 ]; }; then ok "docker compose $version"
  else error "docker compose $version is too old. The compose files need 2.24 or newer."; fi
}

# Names the lines and never prints them: one of them may hold a password.
lines_like() { grep -nE "$1" "$ENV_FILE" | cut -d: -f1 | paste -sd, - ; }

check_file() {
  local lines assignment='^[[:space:]]*[A-Za-z_][A-Za-z0-9_]*='
  if grep -q $'\r' "$ENV_FILE"; then error ".env has Windows line endings, and compose makes them part of each value. Save it with Unix line endings."; fi
  lines="$(grep -nvE "^[[:space:]]*(#|\$)|$assignment" "$ENV_FILE" | cut -d: -f1 | paste -sd, -)"
  if [ -n "$lines" ]; then error ".env must hold only KEY=value lines and comments, without export and without spaces around the equals sign. See line $lines."; fi
  lines="$(lines_like "${assignment}[[:space:]]*#")"
  if [ -n "$lines" ]; then error "In .env, KEY= # comment sets the value to the comment. Put the comment on its own line. See line $lines."; fi
  lines="$(grep -nE "$assignment.*\\\$" "$ENV_FILE" | grep -v '\$\$' | cut -d: -f1 | paste -sd, -)"
  if [ -n "$lines" ]; then caution "In .env, compose reads \$ as the start of a variable. Write \$\$ for a plain \$. See line $lines."; fi
}

check_address() {
  local first reserved path name
  if [ "${RESLOPE_SITES:-off}" = on ]; then
    if [ -z "${RESLOPE_DOMAIN:-}" ] || [ "$url" != "https://$RESLOPE_DOMAIN${RESLOPE_BASE_PATH:-}" ]; then
      error "Sites needs an HTTPS public URL matching RESLOPE_DOMAIN and the mount path."
    fi
    if [ -z "${RESLOPE_INTERNAL_TOKEN:-}" ] || [ -z "${RESLOPE_SITES_ASK_TOKEN:-}" ] || [ "${RESLOPE_INTERNAL_TOKEN:-}" = "${RESLOPE_SITES_ASK_TOKEN:-}" ]; then
      error "Sites needs separate internal and certificate check tokens."
    fi
    for name in RESLOPE_INTERNAL_TOKEN RESLOPE_SITES_ASK_TOKEN; do
      if ! [[ "${!name:-}" =~ ^[A-Za-z0-9._~-]*$ ]]; then error "$name may hold only letters, digits and . _ ~ -, because one of them is part of an address."; fi
    done
    "$ROOT/scripts/deploy/sites-config.sh" || error "The proxy configuration for Sites cannot be written."
    if bundled_caddy; then ok "sites: on, with certificates from the bundled Caddy"
    else info "sites: on. Your own proxy must send every host name of a site to the gateway with its Host header, and hold the certificates."; fi
    if [ -z "${RESLOPE_SITES_PREVIEW_DOMAIN:-}" ]; then info "site previews: off. RESLOPE_SITES_PREVIEW_DOMAIN turns them on."; fi
  elif [ "${RESLOPE_SITES:-off}" != off ]; then
    error "RESLOPE_SITES must be on or off."
  fi
  if [ -z "$url" ]; then
    caution "RESLOPE_PUBLIC_URL is not set. Behind a proxy, sign-in, the origin check and the addresses given to agents then depend on the Host header of each request."
  elif ! [[ "$url" =~ ^https?://[^/[:space:]?#@]+(/[a-zA-Z0-9_-]+)*$ ]]; then
    error "RESLOPE_PUBLIC_URL must look like https://host, with an optional port and path, without credentials and without a slash at the end."
  elif [[ "$url" =~ ^https?://([^/:]+\.)?example\.(net|com|org)(:[0-9]+)?$ ]]; then
    error "RESLOPE_PUBLIC_URL=$url is still the example. Set the address people open, or every change is refused by the origin check."
  else ok "address: $url"; fi

  if ! [[ "$mount" =~ ^(/[a-zA-Z0-9_-]+)*$ ]]; then error "RESLOPE_BASE_PATH must be empty or a path such as /reslope, without a slash at the end."; fi
  first="${mount#/}" first="${first%%/*}"
  while IFS= read -r reserved; do
    if [ "$first" = "$reserved" ]; then error "RESLOPE_BASE_PATH cannot start with /$reserved, which the application uses itself. Choose a path such as /reslope."; fi
  done < <(sed -n 's/^[[:space:]]*"\([^"]*\)".*/\1/p' "$ROOT/config/reserved-base-paths.json")
  path="${url#*://}"
  case "$path" in */*) path="/${path#*/}" ;; *) path="" ;; esac
  if [ "$path" != "$mount" ]; then error "The path in RESLOPE_PUBLIC_URL and RESLOPE_BASE_PATH must be the same."; fi
  [ -n "$mount" ] || return 0
  if [ -z "$url" ]; then error "RESLOPE_BASE_PATH needs RESLOPE_PUBLIC_URL."; fi
  info "path: $mount. The proxy in front must keep it, and must send the OAuth discovery paths to the API."
}

# Compose uses the last of two equal keys, so an empty line is filled in and not followed by a second one.
save_password() {
  local line text="" done=""
  while IFS= read -r line || [ -n "$line" ]; do
    if [[ "$line" =~ ^[[:space:]]*POSTGRES_PASSWORD= ]]; then line="POSTGRES_PASSWORD=$1" done=1; fi
    text="$text$line"$'\n'
  done < "$ENV_FILE"
  [ -n "$done" ] || text="$text"$'\n'"POSTGRES_PASSWORD=$1"$'\n'
  chmod 600 "$ENV_FILE" && printf '%s' "$text" > "$ENV_FILE"
}

check_database() {
  local data
  case "${RESLOPE_DB_DRIVER:-}" in
    ''|postgres) ;;
    sqlite) error "RESLOPE_DB_DRIVER=sqlite is for tests only. Remove it to use PostgreSQL." ;;
    *) error "RESLOPE_DB_DRIVER=$RESLOPE_DB_DRIVER is not valid. Leave it empty to use PostgreSQL." ;;
  esac
  if ! bundled_postgres; then
    if ! split_database_url; then error "Use only one password in RESLOPE_DATABASE_URL."
    elif [[ "$RESLOPE_DATABASE_URL" =~ ^postgres(ql)?:// ]]; then ok "database: external"
    else error "RESLOPE_DATABASE_URL must start with postgres://."; fi
  elif [ -z "${POSTGRES_PASSWORD:-}" ]; then
    # A fixed default could end up on a public server.
    POSTGRES_PASSWORD="$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"
    export POSTGRES_PASSWORD
    if save_password "$POSTGRES_PASSWORD"; then ok "database: bundled ($(pg_image)). A new POSTGRES_PASSWORD is saved in .env. Keep it."
    else error "POSTGRES_PASSWORD is empty, and a new one could not be saved in .env."; fi
  elif ! [[ "$POSTGRES_PASSWORD" =~ ^[A-Za-z0-9_.-]+$ ]]; then
    error "POSTGRES_PASSWORD may hold only letters, digits, _ . and -, because it becomes part of an address."
  else
    data="$(pg_data_path)"
    ok "database: bundled ($(pg_image)), in $data"
    if [ -d "$data" ] && [ -n "$(ls -A "$data" 2>/dev/null)" ]; then
      info "The database already exists and keeps its first password. To change it, use ALTER ROLE reslope PASSWORD in make psql, then change .env."
    fi
  fi
}

check_files() {
  local data name missing=""
  one_of RESLOPE_S3_HISTORY on off
  one_of RESLOPE_STORAGE_DRIVER local s3
  if ! local_files; then
    for name in RESLOPE_S3_ENDPOINT RESLOPE_S3_BUCKET RESLOPE_S3_ACCESS_KEY_ID RESLOPE_S3_SECRET_ACCESS_KEY; do
      [ -n "${!name:-}" ] || missing="$missing $name"
    done
    if [ -n "$missing" ]; then error "The files go to S3, but these settings are empty:$missing"
    else ok "files: S3 bucket $RESLOPE_S3_BUCKET at $(s3_host)"; fi
    return
  fi
  data="$(data_path)"
  ok "files: $data"
  if [ "${RESLOPE_S3_HISTORY:-}" = on ]; then error "RESLOPE_S3_HISTORY=on needs S3 storage."; fi
  if [ -n "${RESLOPE_S3_BUCKET:-}" ]; then caution "RESLOPE_STORAGE_DRIVER=local wins over RESLOPE_S3_BUCKET, so the bucket stays unused."; fi
  if [ -e "$data" ] && [ ! -d "$data" ]; then error "$data is not a directory."; fi
  [ -d "$data" ] || return 0
  if [ ! -w "$data" ]; then caution "You may not write to $data. That is normal once the container has taken it over."; fi
  case "$(stat -f -c %T "$data" 2>/dev/null)" in
    nfs*|cifs|smb*) caution "$data is on a network drive. If the drive keeps the container from taking it over, the app does not start." ;;
  esac
}

check_numbers() {
  numbers RESLOPE_PORT POSTGRES_PORT RESLOPE_PACKAGE_UPLOAD_CONCURRENCY RESLOPE_PACKAGE_JOB_TIMEOUT_MS RESLOPE_ARCHIVE_MAX_BYTES \
    RESLOPE_MAX_BYTES RESLOPE_MAX_FILES RESLOPE_MAX_FILE_BYTES RESLOPE_INLINE_UPLOAD_MAX_BYTES RESLOPE_S3_CACHE_BYTES \
    RESLOPE_RATE_LIMIT_BURST RESLOPE_RATE_LIMIT_PER_MIN RESLOPE_RATE_LIMIT_MAX_KEYS RESLOPE_CONVERT_TIMEOUT_MS RESLOPE_CONVERT_CONCURRENCY \
    RESLOPE_QUOTA_SITES_PER_USER RESLOPE_QUOTA_BYTES_PER_USER RESLOPE_QUOTA_SITES_PER_ANON RESLOPE_QUOTA_BYTES_PER_ANON \
    RESLOPE_ANON_SITE_TTL_DAYS RESLOPE_DELETED_RETENTION_DAYS RESLOPE_AUDIT_RETENTION_DAYS RESLOPE_NOTIFICATION_RETENTION_DAYS \
    RESLOPE_VIEW_RETENTION_DAYS RESLOPE_PERF_LOG_MS
  positive RESLOPE_DB_POOL_SIZE RESLOPE_DATA_MAX_BYTES RESLOPE_DATA_MAX_DOCS RESLOPE_DATA_KEEP_GENERATIONS RESLOPE_DATA_CACHE_BYTES \
    RESLOPE_RETRIEVAL_TEXT_CHARS RESLOPE_RETRIEVAL_ARTIFACT_CHARS
  if [[ "$(trim "${RESLOPE_DB_POOL_SIZE:-}")" =~ ^0*[1-3]$ ]]; then error "RESLOPE_DB_POOL_SIZE must be at least 4."; fi
  if [[ "${RESLOPE_PACKAGE_JOB_TIMEOUT_MS:-}" =~ ^0+$ ]]; then error "RESLOPE_PACKAGE_JOB_TIMEOUT_MS must be more than 0."; fi
  in_range RESLOPE_PACKAGE_UPLOAD_CONCURRENCY 1 16
  in_range RESLOPE_AUDIT_RETENTION_DAYS 0 3650
  in_range RESLOPE_NOTIFICATION_RETENTION_DAYS 1 3650
  if ! [[ "${RESLOPE_VIEW_RETENTION_DAYS:-}" =~ ^0+$ ]]; then in_range RESLOPE_VIEW_RETENTION_DAYS 7 3650; fi
}

# connection NAME PREFIX  A service that asks each person for access.
connection() {
  local id="RESLOPE_$2_CLIENT_ID" secret="RESLOPE_$2_CLIENT_SECRET"
  if [ -z "${!id:-}${!secret:-}" ]; then return; fi
  if [ -z "${!id:-}" ] || [ -z "${!secret:-}" ]; then error "$1 needs both $id and $secret."; fi
  if [ -z "${RESLOPE_SECRET_KEYS:-}" ]; then error "$1 needs RESLOPE_SECRET_KEYS, which encrypts the access people grant."; fi
  if [ -z "$url" ]; then error "$1 needs RESLOPE_PUBLIC_URL for the address it returns people to."; fi
}

check_policy() {
  local policy="${RESLOPE_CREATE_POLICY:-}" oidc="" key
  if [ -n "${RESLOPE_OIDC_ISSUER:-}" ] && [ -n "${RESLOPE_OIDC_CLIENT_ID:-}" ] && [ -n "${RESLOPE_OIDC_CLIENT_SECRET:-}" ]; then oidc=1; fi
  if [ -z "$policy" ]; then if [ -n "${RESLOPE_PUBLISH_API_TOKEN:-}" ]; then policy=token; else policy=open; fi; fi
  case "$policy" in
    open)
      if [ -n "$url" ]; then caution "Anyone who can reach this server can publish (RESLOPE_CREATE_POLICY is open). On a public server use login or token."
      else ok "publishing: open"; fi ;;
    login)
      if [ -n "$oidc" ]; then ok "publishing: people who sign in through $RESLOPE_OIDC_ISSUER"
      else error "RESLOPE_CREATE_POLICY=login needs RESLOPE_OIDC_ISSUER, RESLOPE_OIDC_CLIENT_ID and RESLOPE_OIDC_CLIENT_SECRET."; fi ;;
    token)
      if [ -n "${RESLOPE_PUBLISH_API_TOKEN:-}" ]; then ok "publishing: only with the API token, so uploads in the browser are refused"
      else error "RESLOPE_CREATE_POLICY=token needs RESLOPE_PUBLISH_API_TOKEN."; fi ;;
    *) error "RESLOPE_CREATE_POLICY=$policy is not valid. Use open, login or token." ;;
  esac
  if [ -n "$oidc" ] && [ -z "$url" ]; then error "Sign-in needs RESLOPE_PUBLIC_URL for the address it returns people to."; fi
  one_of RESLOPE_DEFAULT_VISIBILITY public unlisted private
  one_of RESLOPE_DEFAULT_COMMENTS on off
  one_of RESLOPE_DEFAULT_VIEWER_ACCESS edit view
  if [ -n "$oidc" ] && [ "${RESLOPE_DEFAULT_VIEWER_ACCESS:-edit}" = edit ] && [ -z "${RESLOPE_ALLOWED_EMAIL_DOMAINS:-}" ] && [ "${RESLOPE_SIGN_IN_POLICY:-open}" != restricted ]; then
    caution "Anyone may sign in here, and every account can edit every public and unlisted artifact. Set RESLOPE_DEFAULT_VIEWER_ACCESS=view, or limit who can sign in."
  fi
  if [ -n "${RESLOPE_DEFAULT_VISIBILITY:-}" ]; then info "new artifacts are $RESLOPE_DEFAULT_VISIBILITY"
  elif [ -n "$url" ]; then info "New artifacts are private until they are shared. RESLOPE_DEFAULT_VISIBILITY changes this."; fi

  connection "Google Docs" GOOGLE_DOCS
  connection Linear LINEAR
  one_of RESLOPE_RETRIEVAL_SEARCH_SOURCE_FILES on off
  one_of RESLOPE_PACKAGE_WORKER on off
  if [ -n "${RESLOPE_ARCHIVE_READER:-}" ] && [[ "$RESLOPE_ARCHIVE_READER" != /* ]]; then error "RESLOPE_ARCHIVE_READER must be a full path inside the container."; fi
  key="$(trim "${RESLOPE_POSTHOG_KEY:-}")"
  [ -n "$key" ] || return 0
  if ! [[ "$key" =~ ^phc_[A-Za-z0-9_-]+$ ]]; then error "RESLOPE_POSTHOG_KEY must be a project key, which starts with phc_. Do not use a personal key."; fi
  if [ -n "${RESLOPE_POSTHOG_HOST:-}" ] && [[ "$RESLOPE_POSTHOG_HOST" != https://* ]]; then error "RESLOPE_POSTHOG_HOST must start with https://."; fi
}

port_busy() {
  if command -v ss >/dev/null 2>&1; then [ -n "$(ss -Hltn "sport = :$1" 2>/dev/null)" ]
  elif command -v lsof >/dev/null 2>&1; then lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1
  else return 1; fi
}
own_port() { docker ps --format '{{.Names}} {{.Ports}}' 2>/dev/null | grep -E '^reslope-(gateway|postgres|caddy) .*[:.]'"$1->" >/dev/null; }

check_services() {
  local port ports="${RESLOPE_PORT:-4300}"
  local memory number
  case "${RESLOPE_WITH_GOTENBERG:-}" in ''|on|off|pictures) ;; *) error "RESLOPE_WITH_GOTENBERG must be pictures, on or off." ;; esac
  memory="$(pictures_memory)" number="${memory%m}"
  if ! [[ "$memory" =~ ^[1-9][0-9]{1,3}m$ ]] || [ "$number" -lt 64 ] || [ "$number" -gt 1200 ]; then
    error "RESLOPE_PICTURES_MEMORY must be from 64m to 1200m."; fi
  if bundled_gotenberg; then ok "card pictures and document conversion: bundled (${GOTENBERG_IMAGE:-gotenberg/gotenberg:8})"
  elif bundled_pictures; then ok "card pictures: bundled (${GOTENBERG_PICTURES_IMAGE:-gotenberg/gotenberg:8-chromium}), with up to $memory of memory"
    info "document conversion: off, so Office files can only be downloaded. RESLOPE_WITH_GOTENBERG=on turns it on."
  elif [ -n "${RESLOPE_GOTENBERG_URL:-}" ]; then ok "card pictures: external"
  else info "card pictures: off, so the library loads every page live. RESLOPE_WITH_GOTENBERG=pictures turns them on."
    info "document conversion: off, so Office files can only be downloaded. RESLOPE_WITH_GOTENBERG=on turns it on."; fi
  if ! bundled_caddy; then info "proxy: your own, to ${RESLOPE_BIND:-127.0.0.1}:$ports"
  elif [ -z "${RESLOPE_DOMAIN:-}" ]; then error "RESLOPE_WITH_CADDY=on needs RESLOPE_DOMAIN."
  else
    ok "proxy: bundled, for $RESLOPE_DOMAIN. Ports 80 and 443 must be reachable from the internet."
    if [ -n "$url" ] && [ "$url" != "https://$RESLOPE_DOMAIN$mount" ]; then caution "RESLOPE_PUBLIC_URL is $url, but the proxy serves https://$RESLOPE_DOMAIN$mount."; fi
  fi
  if bundled_postgres; then ports="$ports ${POSTGRES_PORT:-55432}"; fi
  if bundled_caddy; then ports="$ports 80 443"; fi
  for port in $ports; do
    if port_busy "$port" && ! own_port "$port"; then caution "Another program already uses port $port."; fi
  done
}

# Only once the settings are right: each proxy reads its own configuration in a container.
check_proxies() {
  export RESLOPE_API_BASE_URL="${RESLOPE_API_BASE_URL:-http://api:4301$mount}"
  check_web || error "The web app would refuse these settings."
  compose run --rm --no-deps -T gateway caddy validate --config /etc/caddy/Caddyfile || error "The gateway would refuse its configuration."
  if bundled_caddy; then
    compose run --rm --no-deps -T caddy caddy validate --config /etc/caddy/Caddyfile || error "The bundled proxy would refuse its configuration."
  fi
}

finish() {
  echo
  if [ "$errors" -gt 0 ]; then fail "$errors error(s), $warnings warning(s). Correct .env and run make doctor again."; exit 1; fi
  if [ "$warnings" -gt 0 ]; then warn "$warnings warning(s). They do not stop the start."; fi
  exit 0
}

check_docker
if [ ! -f "$ENV_FILE" ]; then
  error "There is no .env. Copy .env.example to .env and follow its comments."
  finish
fi
check_file
load_deploy_env
url="${RESLOPE_PUBLIC_URL:-}" mount="${RESLOPE_BASE_PATH:-}"
check_address
if [ -n "${RESLOPE_INSTANCE_COLOR:-}${RESLOPE_INSTANCE_THEME:-}${RESLOPE_INSTANCE_MARK:-}" ]; then
  if ! command -v bun >/dev/null 2>&1; then error "The check of the installation's appearance needs Bun 1.5 or newer."
  else bun --no-env-file - "$ROOT/packages/contracts/src/instance-look.ts" <<'JS' || error "The API would refuse the installation's appearance."
try {
  const { instanceLook } = await import(process.argv[2]);
  const value = key => process.env["RESLOPE_INSTANCE_" + key]?.trim() || "";
  instanceLook(value("COLOR"), value("THEME"), value("MARK"));
} catch ({ message }) { console.error(message); process.exitCode = 1; }
JS
  fi
fi
check_database
check_files
check_numbers
check_policy
check_services
if [ "$errors" -eq 0 ]; then check_proxies; fi
info "compose files: $(compose_files)"
finish
