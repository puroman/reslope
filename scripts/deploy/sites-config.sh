#!/usr/bin/env bash
# Writes the Caddy configuration for RESLOPE_SITES=on into deploy/generated. compose.sh and make do this before each start.
# It needs no program that a server may lack. With Sites off nothing here is used.
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
load_deploy_env

name='^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$'
checked() {
  local value="$1" from="$2"
  if ! [[ "$value" =~ $name ]]; then fail "$from holds \"$value\", which is not a host name in lower case." >&2; exit 1; fi
}
list() { printf '%s\n' "${1:-}" | tr ',' '\n' | while IFS= read -r item; do item="$(trim "$item")"; [ -z "$item" ] || printf '%s\n' "$item"; done; }

app="${RESLOPE_DOMAIN:-}" share="${RESLOPE_PUBLIC_SHARE_DOMAIN:-}" preview="${RESLOPE_SITES_PREVIEW_DOMAIN:-}"
checked "$app" RESLOPE_DOMAIN
[ -z "$share" ] || checked "$share" RESLOPE_PUBLIC_SHARE_DOMAIN
[ -z "$preview" ] || checked "$preview" RESLOPE_SITES_PREVIEW_DOMAIN
# On Reslope Cloud the app of each workspace and each site of the default domain have a name below one domain.
workspaces="" defaults=""
if [ "$(printf '%s' "${RESLOPE_CLOUD:-}" | tr '[:upper:]' '[:lower:]')" = on ]; then
  workspaces="${RESLOPE_CLOUD_DOMAIN:-}" defaults="${RESLOPE_SITES_DEFAULT_DOMAIN:-}"
  checked "$defaults" RESLOPE_SITES_DEFAULT_DOMAIN
  [ -z "$workspaces" ] || checked "$workspaces" RESLOPE_CLOUD_DOMAIN
fi
retired="$(list "${RESLOPE_REDIRECT_HOSTS:-}")" early="$(list "${RESLOPE_SITES_PREISSUE:-}")"
for host in $retired; do checked "$host" RESLOPE_REDIRECT_HOSTS; done
for host in $early; do checked "$host" RESLOPE_SITES_PREISSUE; done
tls="${RESLOPE_SITES_TLS:-acme}" provider="${RESLOPE_DNS_PROVIDER:-}"
case "$tls" in acme|internal) ;; *) fail "RESLOPE_SITES_TLS must be acme or internal." >&2; exit 1 ;; esac
if [ "$tls" = acme ] && [ -n "$share$preview$early$workspaces$defaults" ] && ! [[ "$provider" =~ ^[a-z0-9_]+$ ]]; then
  fail "RESLOPE_DNS_PROVIDER is needed for the certificates of RESLOPE_PUBLIC_SHARE_DOMAIN, RESLOPE_SITES_PREVIEW_DOMAIN, RESLOPE_SITES_PREISSUE and RESLOPE_CLOUD, with a Caddy image that has its plugin." >&2; exit 1
fi

# One certificate for a whole domain, or one before the DNS points here. Both need the DNS-01 check.
dns_tls() {
  if [ "$tls" = internal ]; then printf '\ttls internal\n'; else printf '\ttls {\n\t\tdns %s {env.RESLOPE_DNS_API_TOKEN}\n\t}\n' "$provider"; fi
}
block() { # addresses, handler, tls
  printf '\n%s {\n%s\n\tencode zstd gzip\n\troute {\n\t\timport /etc/caddy/%s.caddy\n\t}\n}\n' "$1" "$3" "$2"
}
commas() { printf '%s' "$1" | tr '\n' ',' | sed 's/,$//; s/,/, /g'; }

target="$ROOT/deploy/generated"
mkdir -p "$target"
{
  cat <<'CADDY'
# Made by scripts/deploy/sites-config.sh. Do not edit.
{
	on_demand_tls {
		ask http://api:4302/internal/sites/tls-ask?token={$RESLOPE_SITES_ASK_TOKEN}
	}
	# The address of the question above holds a token.
	log {
		format filter {
			wrap json
			fields {
				url delete
				error regexp "token=[^&\" ]+" "token=REDACTED"
				msg regexp "token=[^&\" ]+" "token=REDACTED"
			}
		}
	}
}
CADDY
  printf '\n%s {\n' "$app"
  [ "$tls" = acme ] || printf '\ttls internal\n'
  cat <<'CADDY'
	encode zstd gzip
	route {
		request_header X-Real-IP {http.vars.client_ip}
		import /etc/caddy/routes.caddy
	}
}
CADDY
  for host in $retired; do
    printf '\n%s {\n' "$host"
    [ "$tls" = acme ] || printf '\ttls internal\n'
    printf '\tredir https://%s{uri} 308\n}\n' "$app"
  done
  if [ -n "$workspaces" ]; then
    printf '\n*.%s {\n%s\n' "$workspaces" "$(dns_tls)"
    printf '\tencode zstd gzip\n\troute {\n\t\trequest_header X-Real-IP {http.vars.client_ip}\n\t\timport /etc/caddy/routes.caddy\n\t}\n}\n'
  fi
  if [ -n "$defaults" ]; then block "*.$defaults" sites "$(dns_tls)"; fi
  if [ -n "$share" ]; then block "*.$share, $share" sites "$(dns_tls)"; fi
  if [ -n "$preview" ]; then block "*.$preview" previews "$(dns_tls)"; fi
  if [ -n "$early" ]; then block "$(commas "$early")" sites "$(dns_tls)"; fi
  issuer=""
  [ "$tls" = acme ] || issuer=$'\n\t\tissuer internal'
  block https:// sites "$(printf '\ttls {\n\t\ton_demand%s\n\t}' "$issuer")"
  # What only this server has, such as redirects of other domains.
  if [ -f "$ROOT/deploy/extra.caddy" ]; then printf '\n'; cat "$ROOT/deploy/extra.caddy"; fi
} > "$target/Caddyfile.new" && mv "$target/Caddyfile.new" "$target/Caddyfile"

{
  cat <<'CADDY'
# Made by scripts/deploy/sites-config.sh. Do not edit.
{
	servers {
		trusted_proxies static {$RESLOPE_TRUSTED_PROXIES}
		trusted_proxies_strict
	}
}

:4300 {
	route {
		request_header X-Real-IP {http.vars.client_ip}
CADDY
  printf '\t\t@app host %s\n\t\thandle @app {\n\t\t\timport /etc/caddy/routes.caddy\n\t\t}\n' "$app"
  if [ -n "$retired" ]; then printf '\t\t@retired host %s\n\t\thandle @retired {\n\t\t\tredir https://%s{uri} 308\n\t\t}\n' "$(printf '%s' "$retired" | tr '\n' ' ')" "$app"; fi
  if [ -n "$workspaces" ]; then printf '\t\t@workspaces host *.%s\n\t\thandle @workspaces {\n\t\t\timport /etc/caddy/routes.caddy\n\t\t}\n' "$workspaces"; fi
  if [ -n "$preview" ]; then printf '\t\t@preview host *.%s\n\t\thandle @preview {\n\t\t\timport /etc/caddy/previews.caddy\n\t\t}\n' "$preview"; fi
  cat <<'CADDY'
		# Sites and public shares. Any other host name gets 404 there.
		handle {
			import /etc/caddy/sites.caddy
		}
	}
}
CADDY
} > "$target/Gatewayfile.new" && mv "$target/Gatewayfile.new" "$target/Gatewayfile"
