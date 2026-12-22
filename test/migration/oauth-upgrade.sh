#!/usr/bin/env bash
# Run from the repository root with a disposable database.
set -euo pipefail
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
base=$(git rev-parse "${1:-origin/main}")
echo "Checking both directions against $base"
mkdir "$scratch/base"
git archive "$base" | tar -x -C "$scratch/base"
ln -s "$PWD/node_modules" "$scratch/base/node_modules"
cp test/{oauth,sign-in}-upgrade.test.ts "$scratch/base/test/"
run() (
  cd "$1"
  OAUTH_UPGRADE_STEP="$2" node_modules/.bin/vitest run test/{oauth,sign-in}-upgrade.test.ts
)
for direction in upgrade rollback; do
  export OAUTH_UPGRADE_DIR="$scratch/$direction"
  mkdir "$OAUTH_UPGRADE_DIR"
  if [[ $direction == upgrade ]]; then
    run "$scratch/base" issue
    run . accept
  else
    run . issue
    run "$scratch/base" accept
  fi
done
