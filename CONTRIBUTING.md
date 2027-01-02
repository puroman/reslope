# Contributing to Reslope

Start with a person who needs help. Could an account, share, export or published page
already solve their problem? Keep a PR to one topic and send unrelated refactors separately.
You are responsible for the result and the checks, including work done with a coding agent.

Follow the [issue rules](docs/ISSUES.md) and [AI agent rules](docs/ISSUES.md#ai-agents) when opening, triaging or closing issues.

## Start with a small contribution

[Good first issues](https://github.com/puroman/reslope/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) and [good second issues](https://github.com/puroman/reslope/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+second+issue%22) are reserved for outside contributors.

- **Reproduce a bug.** Search [existing issues](https://github.com/puroman/reslope/issues)
  first. Report what you expected, the version and the smallest steps that fail.
  Use synthetic data. Keep tokens, private links and personal files out of reports.
  Follow [the private reporting instructions](SECURITY.md#reporting-a-vulnerability) for security issues.
- **Improve an example.** Run [the two-version report](cli/examples/README.md) in a
  clean directory. If you find a missing step, fix it and check the instructions again.
  Run `bun run check:readme` for documentation links. The [developer site](website/README.md)
  has its own browser check.
- **Propose a feature.** For a large change, describe the task, current workaround
  and expected outcome. From 1 February 2027, start new community ideas in Discussions.
  Explain how the change works for a person and their agent.

Follow the [code of conduct](CODE_OF_CONDUCT.md). When you open a PR, include
a short way to verify the result, which checks ran and any limits you found.

## Design for people and agents

- Give browser actions an equivalent over HTTP or MCP with useful errors and safe retries.
  Support compatible clients without requiring a particular model, host or paid service.
- Build domain-agnostic primitives; gate specialized UX by explicit capability (never slug allowlists or rollout flags).
  Apply the [five questions](#keep-the-platform-domain-agnostic). Use permissions and owner consent.
  Document any external service requirements as configuration.
- Keep rules behind small interfaces independent of transports and databases.
  See the [architecture guide](docs/ARCHITECTURE.md) and run `bun run check:architecture`.
- Preserve URLs, content, permissions and settings across upgrades. The previous
  release must still start.

### Keep the platform domain-agnostic

Ask these questions before adding a feature to the platform. If an answer is no, build it in an artifact or a template instead.

1. Can an unrelated application use the same primitive without domain-specific knowledge?
2. Can applications that do not need it avoid its interface and dependencies?
3. Are persistent effects and authorization defined independently of the browser?
4. Does the design preserve consent, old versions, and existing user data?
5. Can the motivating example be removed without breaking platform functionality?

## Try a change locally

### Quickstart for contributors

For a test-only setup, open the `dev` branch in [GitHub Codespaces](https://github.com/puroman/reslope/blob/dev/.devcontainer/README.md).
Wait for setup to finish, then run `bun run test` at the repository root.
For PostgreSQL checks inside Codespaces, use `sh .devcontainer/test-pg.sh`.
It uses the bundled service without starting Docker inside the workspace.

#### Run the web app and API locally

Install Git, [Bun 1.5](https://bun.com/docs/installation), Docker and a C compiler
with libarchive headers. On Debian or Ubuntu, use `sudo apt install build-essential libarchive-dev`.
On macOS, install the Xcode Command Line Tools and run `brew install libarchive`.
Check that `bun --version` prints 1.5.x and `docker info` can reach the daemon.

```sh
git clone https://github.com/puroman/reslope.git
cd reslope
bun install
bun install --cwd cli
bun run dev
```

Wait for the `Web` line, then open [Reslope](http://127.0.0.1:4310/) and sign in
as **Fixture Owner**. The first run builds the archive reader, API and web app
and pulls `postgres:18` if needed. One loopback gateway serves the web app, API
and MCP (`/mcp`). No `.env`, credentials or separate Compose step is needed.
Ctrl-C removes the temporary database and uploads. Restart to rebuild after edits.

### Troubleshooting

- **Install stalls.** Stop it and retry with `BUN_FEATURE_FLAG_DISABLE_IPV6=1 bun install`.
  Add `--cwd cli` for the CLI. A blocked `core-js` postinstall can stay blocked.
- **Missing `archive.h` or archive reader.** Install the headers above, then run
  `bun run build:archive` from the repository root.
- **Port 4310 in use.** Run `PORT=4311 bun run dev` and use the printed URL.
- **`no such service: postgres`.** For a persistent [self-hosted installation](README.md#self-host),
  follow the README in a separate checkout. `make doctor` saves a database password in
  the new `.env`. `make up` combines `docker-compose.yml` with `compose/postgres.yml`
  for the bundled database. Visit `http://127.0.0.1:4300/`. `make down` keeps local data.
- **PostgreSQL enters recovery during `make test-pg`.** The test database lives in
  memory. If Docker logs show a killed PostgreSQL process, check Docker’s memory
  limit and retry when other database tests have finished.

### Gateway and CLI options

- Choose the gateway port with `PORT` and a mount prefix with `RESLOPE_BASE_PATH`.
- To be an administrator, start with `RESLOPE_ADMIN_EMAILS=owner@team.example.test bun run dev`,
  select Fixture Owner and use `reslope login --allow admin`.
- To try the CLI, set `RESLOPE_CONFIG_DIR` for a separate profile before login.
  In another terminal run the following and approve the printed link in the browser.
  Keep the same base URL for subsequent commands.

```sh
bun run --cwd cli build
export RESLOPE_CONFIG_DIR="$(mktemp -d)"
export RESLOPE_URL=http://127.0.0.1:4310
bun cli/bin/reslope.js login
```

The [multi-client test](test/migration/multi-client/README.md) checks the installed CLI,
remote MCP and Chromium against one artifact and version.

## Rules for changes

1. Write the test before changing behavior. Show that a regression test fails without the fix.
2. Keep uploaded HTML inside the sandboxed iframe, preserve the preview CSP and validate all
   user paths with `safeRelativePath`. Any change to these protections requires a security
   review. See the [threat model](SECURITY.md).
3. Keep PostgreSQL as the only production metadata store. Runtime rejects test-only SQLite.
   Change the schema only with a new [migration](docs/ARCHITECTURE.md#database), additive if possible.
4. Never edit a numbered migration once shared or applied. Add another migration. Never
   remove tracking rows to repeat imports. Run `make test-pg` for store changes. Add
   authorization regressions to `test:pg:rbac`, used by that target and CI.
5. For each setting add a getter in `src/lib/config.ts`, an entry in `.env.example`
   and instructions in `SELFHOST.md`. Catch silent configuration mistakes in
   `scripts/deploy/doctor.sh`.
6. Use English for code, comments, commits and documentation. Get `t` from `useUi()`
   in `packages/ui/runtime.tsx` and wrap interface copy in `t("English text")`.
7. Say how the command line covers a new route, live setting, agent tool or command: add it to
   `cli/test/abilities.txt` and run `bun run generate:cli-coverage`, which also updates
   [the readable list](docs/CLI-COVERAGE.md). If the command comes later, add the planned command to
   `cli/test/ability-gaps.txt` and open an issue for it.

### Interface checks

Use `packages/ui/design` controls, shared Lucide sizes, token colors and CSS custom
properties for inline styles. `bun lint` checks these choices. It also reports classes that
Tailwind does not know, that conflict or that repeat. A class that only marks an element for a
stylesheet, script or test goes into the list in `scripts/design/tailwind-lint.mjs`. Confirm
destructive actions with the in-app dialog.

Use Tailwind’s spacing scale for padding, margins, gaps, dimensions, offsets and
translations. At the default size, `p-1.25` is 5px. In brackets, use `--spacing()`
or named tokens for fixed lengths, including inside `calc()`, `min()` and fallbacks.
Percentages, viewport units such as `100dvh`, container units and text-relative
`em` remain available. Give a fixed viewport or other intrinsic size a theme name.

Generate tokens with `bun scripts/design/tokens.mjs`. Run `bun run lint` and
`bun run check:tokens`. Stylelint checks color, type, spacing, shape, layers and
motion, limits breakpoints and selector specificity, and keeps `ds-*` classes
out of stylesheets.

On Linux, set `E2E_CHROME` to the Chrome executable and run `bun run check:gallery`.
It compares the full gallery, the pages that the server writes itself and whole pages of
the four apps in light and dark. If it fails, look in
`test-results/gallery/` for the saved and current pictures and the changes in pink.
For an intentional change, run `bun run design:update` with Docker running. It uses
the same Linux image and Chrome as CI. Review the changed files in `test/design-gallery/pictures/` before committing.

## Verify the affected components

Bun runs the scripts, tests and both servers. Use the package scripts to build and typecheck. They use TypeScript 7.1.2 via
`typescript-compiler` in the workspace and directly in the CLI. Lint and
architecture checks use the TypeScript 6 API.

Run these from the repository root, one at a time. Lint generates the mobile types.
The unit suite uses SQLite and needs no running services. `make test-pg` starts
its own PostgreSQL container and removes it on exit.

```sh
bun run build:archive
bun run lint
bun run test
bun run typecheck
bun run --cwd cli test
make test-pg
```

Set `E2E_CHROME` to the Chrome executable for browser and image checks. For a change to the web app, the shared client or
an answer of the API, also run `bun run test:clients`: [full-stack tests](test/migration/multi-client/README.md) of the real API, web app and CLI.

For a change to a phone screen of the web app, also run a few of them in Safari's engine. `bunx playwright-core@1.66.1 install webkit`
gets it, and `E2E_WEBKIT` is the path of its `pw_run.sh`:

```sh
bun run --cwd apps/web build && bun run --cwd apps/web test:webkit
```

```sh
docker build --target api -t reslope-api:ci .
docker build --target web -t reslope-web:ci .
bun test --timeout 300000 ./test/migration/images/standalone.test.mts
```

`bun test` runs the `node:test` suites in `*.test.mts`, and Vitest runs `*.test.ts`. Built-in
modules keep their `node:` names, which Bun implements. The API uses `Bun.serve` and `Bun.SQL`,
with `pg` for event notifications. A test in `test/bun-only.test.ts` keeps Node.js and npm out.
The patch in `patches/` lets Puppeteer parse its own selectors, because Bun escapes `¶` in a
regular expression's `source`. Remove it when either project fixes this.

### Dependency licenses

Every dependency needs a license no more restrictive than MIT. See the
[rules](docs/CI.md#dependency-licenses). After changing a `package.json` or lockfile, run
`bun scripts/package-inventory.mjs` and commit `docs/npm-packages.tsv`. Follow the `action`
in each JSON line if it fails. Prefer another package to an exception. Only a maintainer can
approve one. It needs a linked issue and a new `exceptionLimit` in the same PR.

`bun install` in the root folder turns on a pre-commit hook for the clone and all its worktrees.
It runs the same check when a commit touches a `package.json`, a lockfile, the inventory or the
license policy. The installer changes no git settings and does nothing in CI or without `.git`.
An existing `pre-commit` hook is kept as `.git/hooks/pre-commit.before-reslope` and runs first.
Other hooks stay as they are. If you set `core.hooksPath` yourself, the installer leaves that
folder alone and prints a warning. Call `.githooks/pre-commit` from your own hook there.

## Submit a pull request

Fork Reslope, create a branch from `main` in your fork and open a pull request
into `puroman/reslope:main`, the default branch.

[CI](docs/CI.md) runs Check (static, unit, postgres, electron, integration and
`ci-pass`) and Design. Desktop changes matching the workflow paths also build
on Linux x64 and ARM64. Packaging changes add macOS. If a job fails, open the
red check in the PR to see the failing step and logs. Push a fix to the same
branch to run the checks again. A missing or failing `ci-pass` blocks merging.

Maintainers' work reaches `main` through a `promote/*` branch cut from the tip of
`dev`. The gate rejects a PR from `dev` itself, because merging it deletes `dev`.
See [Promotion](docs/CI.md#promotion).

AI-assisted contributions are welcome. Use the name and email of the person running
the agent as the Git author. Reserve `Co-authored-by:` trailers for human collaborators.
You can describe how you used AI in the PR.

Use `git commit -s -m "fix: …"` to add your name and email in a `Signed-off-by:`
trailer to every commit. This certifies under the
[Developer Certificate of Origin](https://developercertificate.org) that you wrote
the change or can submit it under the [MIT License](LICENSE). No separate registration
or signature is needed. Preserve all third-party notices and run `bun run check:licenses`
after building both apps.

CI checks each commit. To add missing sign-offs to a branch based on the default
branch, use `git rebase --signoff origin/HEAD`. Keep English titles under 72 characters.
Explain the work in the PR. Wait for green checks including DCO, types, lint, unit,
PostgreSQL, CLI and Docker checks.

If people will notice your change, add a file to [changelog](changelog/README.md). Only a release
edits [CHANGELOG.md](CHANGELOG.md).
Write what they can do now or what stopped going wrong, and link the PR. Skip refactors and tests.

## Publish a release

1. In a PR, run `bun run changelog X.Y.Z YYYY-MM-DD "What the release is about."` with one or two
   sentences. It joins the files in `changelog` into a new section of the changelog, breaking
   changes first, and deletes them. Then read the section as a whole and put the entries that
   matter most first.
2. Set the same version everywhere. `test/changelog.test.ts` names any place you missed.
3. State a speed or memory gain only with a measurement in [the benchmarks](docs/BENCHMARKS.md).
   Report what got worse too.
4. After the merge and a green `main`, tag that commit `vX.Y.Z` and push the tag. Never move a tag
   after people have started using it.
5. The tag starts a [workflow](apps/desktop/README.md#for-a-release) that makes the files of the
   desktop app and leaves a draft of the release with them. Wait for it. Without the draft, do not
   publish: every desktop app looks for `releases.json` in the latest release, and finds no
   update when it is not there. Only until the first release with the app you can publish without it.
6. Paste the section of the changelog into the draft, mark it as the latest release and publish it.

## Agent-first principle

Build HTTP, MCP and CLI access first. A UI is optional. CI enforces this in three ways.

- `bun run check:agent-parity` checks each operation's `x-agent` against the MCP
  manifest and live CLI help. Map the same user outcome, including options and
  steps of a larger command. Reusing a command is fine. Repeating an operation
  ID or method and path is an error. The weekly percentage counts operations
  with both surfaces divided by JSON route operations excluding permanent
  exceptions. Expiring exemptions stay in the denominator.
  The generator also checks retrieval and template mappings separately.
  `reslope_feedback` and `reslope_templates` specialize thread listing and search.
  `reslope_guide` serves the standalone `reslope://guide` resource.
- `bun run check:architecture` checks web and shared client requests against
  OpenAPI. Keep browser navigation within the router. Use the client for API
  calls and avoid server actions. A missing surface or session-only operation
  needs a reason, positive issue number and UTC expiry date. Replace the
  exemption with a mapping before it expires. Web requests that no server
  answers, such as commands for the desktop app, are permanent exceptions in
  [web-exceptions.mjs](scripts/web-exceptions.mjs).
- `bun run check:agent-acceptance-changed` requires changes under
  `packages/contracts/routes/**`, `src/lib/**` or `apps/api/src/**` to add or
  modify a scenario or harness under `test/agent-acceptance/**/*.ts` or the
  shared `test/remote-mcp/session.ts` harness. Deletions do not count. Run
  `bun run test:agent-acceptance` locally. CI compares the PR head with its
  merge base, pushes with the prior tip, and manual promotions with main.
  On main a manual run checks the last commit. There is no opt-out.

Keep permanent exceptions rare. Use `x-agent.permanent` with exactly a short
`reason` and a `category` of `protocol`, `provider-callback`, `browser-redirect`
or `public-asset`. Session-cookie-only operations still require an expiring
exemption. CI checks the exact count across route files, generated operations and web exceptions
against `permanentLimit` in [agent-exceptions.json](packages/contracts/agent-exceptions.json).
Update that pin in the same PR whenever the count increases or decreases.
