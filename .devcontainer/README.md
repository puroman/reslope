Open the repository in Codespaces and wait for setup to finish. From the repository root, run:

- `bun run test` for the unit suite.
- `sh .devcontainer/test-pg.sh` for the same suites as `make test-pg`.

PostgreSQL runs on the Compose network. Stopping its container clears the test database.
