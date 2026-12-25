#!/usr/bin/env bash
# Times three public pages over HTTP/2. It sends no credentials and refuses an address that holds some.
set -euo pipefail
if [ $# -eq 0 ] || [ -z "$1" ]; then echo "Usage: performance.sh https://your-domain.example" >&2; exit 1; fi
if [[ ! "$1" =~ ^https?://[^/?#@]+/?$ ]]; then
  echo "Give only the origin, such as https://your-domain.example, without credentials, a path or a query." >&2
  exit 1
fi
case "$(curl --version)" in
  *HTTP2*) ;;
  *) echo "This curl cannot speak HTTP/2, so it cannot show which protocol the site offers. Use one that can." >&2; exit 2 ;;
esac
for page in "/?scope=public" /me /for-agents; do
  curl --silent --show-error --http2 --compressed --max-time 20 --output /dev/null \
    --write-out "$page status=%{http_code} protocol=%{http_version} first_byte=%{time_starttransfer}s total=%{time_total}s bytes=%{size_download}\n" \
    "${1%/}$page"
done
