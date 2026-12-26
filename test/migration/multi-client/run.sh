#!/bin/sh
# Builds what the multi-client tests need, then runs all of them, two at a time, or only those named: run.sh feed-upload account
# Set E2E_CHROME. SKIP_BUILD=1 keeps the builds that are there. The output of each file goes to the folder it names first.
set -eu
cd "$(dirname "$0")/../../.."
[ -x "${E2E_CHROME:-}" ] || { echo "Set E2E_CHROME to a Chrome executable" >&2; exit 2; }
if [ -z "${SKIP_BUILD:-}" ]; then
  # Without the archive reader an upload of a package waits until the test gives up.
  bun run build:archive && bun run build
fi
logs=$(mktemp -d "${TMPDIR:-/tmp}/multi-client.XXXXXX")
export logs
echo "Logs: $logs"
[ $# -gt 0 ] || set -- $(ls test/migration/multi-client/*.test.mts | sed 's|.*/||; s|\.test\.mts$||')
printf '%s\n' "$@" | xargs -P 2 -n 1 sh -c '
  log="$logs/$1.log"
  if bun test --timeout 120000 "./test/migration/multi-client/$1.test.mts" > "$log" 2>&1; then echo "ok    $1"
  else echo "FAIL  $1"; grep -a "^(fail)" "$log" || tail -5 "$log"; exit 1; fi' run
