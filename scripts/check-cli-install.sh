#!/bin/sh
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
version=$(bun -p 'require("./cli/package.json").version')
(cd cli && bun pm pack --destination "$tmp" --quiet)
cd "$tmp"
printf '%s\n' '{"private":true}' > package.json
bun add --ignore-scripts ./reslope-*.tgz
test "$(node_modules/.bin/reslope --version)" = "$version"
node_modules/.bin/reslope mcp --help >/dev/null

# The short name answers like the long one.
answer() {
  status=0
  RESLOPE_URL=http://127.0.0.1:9 RESLOPE_CONFIG_DIR="$tmp/config" "node_modules/.bin/$@" 2>&1 || status=$?
  echo "exit $status"
}
for command in --version whoami find; do test "$(answer rslp $command)" = "$(answer reslope $command)"; done

# A folder must not configure the CLI or run code in it.
echo 'throw new Error("preloaded")' > preload.js
echo 'preload = ["./preload.js"]' > bunfig.toml
echo 'RESLOPE_URL=file:///from-dotenv' > .env
if message=$(env -u RESLOPE_URL RESLOPE_CONFIG_DIR="$tmp/config" node_modules/.bin/reslope whoami 2>&1); then :; fi
case $message in
  *preloaded*|*from-dotenv*) echo "The CLI read .env or bunfig.toml from the current directory." >&2; exit 1 ;;
esac
