#!/bin/sh
# Same suites as make test-pg, using the Compose service instead of nested Docker.
set -eu
export RESLOPE_DATABASE_URL='postgres://t:t@127.0.0.1:5432/t?sslmode=disable'
bun --bun vitest run test/db-postgres.integration.test.ts test/artifact-data-store.integration.test.ts
RESLOPE_DB_DRIVER=postgres bun run test:pg:rbac
