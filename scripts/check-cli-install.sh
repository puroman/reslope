#!/bin/sh
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
version=$(node -p 'require("./cli/package.json").version')
(cd cli && npm pack --pack-destination "$tmp" --silent)
cd "$tmp"
printf '%s\n' '{"private":true}' > package.json
npm install --no-audit --no-fund --ignore-scripts ./reslope-*.tgz
test "$(node_modules/.bin/reslope --version)" = "$version"
node_modules/.bin/reslope mcp --help >/dev/null
