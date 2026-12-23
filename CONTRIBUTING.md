# Contributing to Reslope

Start with a person who needs help. Could an account, share, export or published page
already solve their problem? Keep a PR to one topic and send unrelated refactors separately.
You are responsible for the result and the checks, including work done with a coding agent.

## Design for people and agents

- Give browser actions an equivalent over HTTP or MCP with useful errors and safe retries.
  Support compatible clients without requiring a particular model, host or paid service.
- Offer features to every artifact. Use permissions and owner consent. Never add
  rollout flags or slug allowlists. Document any external service requirements as configuration.
- Keep rules behind small interfaces independent of transports and databases.
  See the [architecture guide](docs/ARCHITECTURE.md) and run `npm run check:architecture`.
- Preserve URLs, content, permissions and settings across upgrades. The previous
  release must still start.

## Try a change locally

For a lasting installation see [server setup](SELFHOST.md). For development install
Node 24, Docker for PostgreSQL 18, a C compiler and libarchive headers.
Run from the repository root.

```sh
npm ci
npm ci --prefix cli
npm run dev
```

Open `http://127.0.0.1:4310/` and sign in with a fixture account. One loopback gateway
serves the built web app, API and MCP (`/mcp`). The web process gets only its connection
settings. Each run starts a local identity provider with fresh database and artifact
storage. Ctrl-C removes the disposable data.

- Choose the gateway port with `PORT` and a mount prefix with `RESLOPE_BASE_PATH`.
- To use `/admin`, start with `RESLOPE_ADMIN_EMAILS=owner@team.example.test npm run dev`
  and select Fixture Owner.
- To try the CLI, set `RESLOPE_CONFIG_DIR` for a separate profile before login.
  In another terminal run the following and approve the printed link in the browser.
  Keep the same base URL for subsequent commands.

```sh
npm run build --prefix cli
RESLOPE_URL=http://127.0.0.1:4310 node cli/bin/reslope.js login
```

The [multi-client test](test/migration/multi-client/README.md) checks the installed CLI,
remote MCP and Chromium against one artifact and version.

## Rules for changes

1. Write the test before changing behavior. Show that a regression test fails without the fix.
2. Keep uploaded HTML inside the sandboxed iframe, preserve the preview CSP and validate all
   user paths with `safeRelativePath`. Any change to these protections requires a security
   review. See the [threat model](SECURITY.md).
3. Keep PostgreSQL as the only production metadata store. Runtime rejects test-only SQLite.
   Replicas can start together. An advisory lock serializes schema updates. Make them
   idempotent with `CREATE … IF NOT EXISTS` and additive `ALTER` statements.
4. Never edit a numbered migration once shared or applied. Add another migration. Never
   remove tracking rows to repeat imports. Run `make test-pg` for store changes. Add
   authorization regressions to `test:pg:rbac`, used by that target and CI.
5. For each setting add a getter in `src/lib/config.ts`, an entry in `.env.example`
   and instructions in `SELFHOST.md`. Catch silent configuration mistakes in
   `scripts/deploy/doctor.sh`.
6. Use English for code, comments, commits and documentation. Get `t` from `useUi()`
   in `packages/ui/runtime.tsx` and wrap interface copy in `t("English text")`.

### Interface checks

Use `packages/ui/design` controls, shared Lucide sizes, token colors and CSS custom
properties for inline styles. ESLint checks these choices. Confirm destructive actions
with the in-app dialog.

Generate tokens with `node scripts/design/tokens.mjs`. Run `npm run lint` and
`npm run check:tokens`. Stylelint checks color, type, spacing, shape, layers and
motion, limits breakpoints and selector specificity, and keeps catalogue classes
inside the catalogue.

## Verify the affected components

Use npm scripts to build and typecheck. They use TypeScript 7.1.2 via
`typescript-compiler` in the workspace and directly in the CLI. Lint and
architecture checks use the TypeScript 6 API.

```sh
npm test
npm run typecheck
npm run lint
npm test --prefix cli
make test-pg
```

Set `E2E_CHROME` to the Chrome executable for browser and image checks.

```sh
docker build --target api -t reslope-api:ci .
docker build --target web -t reslope-web:ci .
node --test test/migration/images/standalone.test.mts
```

### Optional Bun runtime

Use Node 24 and npm for installation, builds and the test harness. Install Bun 1.5.0
alongside them. `RESLOPE_TEST_BUN="$(command -v bun)" npm run dev` runs one API and one
web process under Bun. For configured builds use separate terminals.

| Directory | Command | Runtime |
| --- | --- | --- |
| Repository root | `bun apps/api/dist/server.mjs` | `Bun.serve` and `Bun.SQL`, with `pg` for event notifications |
| `apps/web` | `bun server.mjs` | Loads public assets from the Vite manifest into memory |

Node commands and container images stay the same. Run these checks after building.

```sh
export RESLOPE_TEST_BUN="$(command -v bun)"
npm run test:transport -w @reslope/api
npm run test:ssr -w @reslope/web
unset RESLOPE_TEST_BUN
```

## Submit a pull request

Use `git commit -s -m "fix: …"` to add your name and email in a `Signed-off-by:`
trailer to every commit. This certifies under the
[Developer Certificate of Origin](https://developercertificate.org) that you wrote
the change or can submit it under the [MIT License](LICENSE). No separate registration
or signature is needed. Preserve all third-party notices and run `npm run check:licenses`
after building both apps.

CI checks each commit. To add missing sign-offs to a branch based on the default
branch, use `git rebase --signoff origin/HEAD`. Keep English titles under 72 characters.
Explain the work in the PR. Wait for green checks including DCO, types, lint, unit,
PostgreSQL, CLI and Docker checks. CI also tests the Bun services.
