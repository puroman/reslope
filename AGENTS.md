# Working in this repository

Start with [CONTRIBUTING.md](CONTRIBUTING.md) for product goals, design and checks.
Follow the [issue rules](docs/ISSUES.md) and [AI agent rules](docs/ISSUES.md#ai-agents) when opening, triaging or closing issues.
Keep deployment-specific notes with the operator.

## While coding

- Follow `src/lib/retrieval`. Give each new set of product rules a guarded module and
  thin HTTP and MCP adapters. Add a forbidden import example to `bun run check:architecture`
  for each module. Never weaken a guard to pass the check.
- Build domain-agnostic primitives; gate specialized UX by explicit capability (never slug allowlists or rollout flags).
  Before adding a feature, answer the five questions:
  1. Can an unrelated application use the same primitive without domain-specific knowledge?
  2. Can applications that do not need it avoid its interface and dependencies?
  3. Are persistent effects and authorization defined independently of the browser?
  4. Does the design preserve consent, old versions, and existing user data?
  5. Can the motivating example be removed without breaking platform functionality?
- Display uploads only inside the sandboxed preview iframe. Never relax its CSP.
  Check every user path with `safeRelativePath`. For sandbox, path and API limits
  see `src/content/publish-skill.md`, served as `/for-agents.md`.
- Wrap interface text in `t("English")`. Write server and API errors in plain English.
- Every metadata or storage backend needs an environment-gated integration test
  like `test/*.integration.test.ts`. PostgreSQL remains the only production metadata store.

## Before handoff

Branch internal work from the latest `dev` and open PRs into `dev`. Run the
checks below locally before opening a PR. On a PR into `dev` only the
design rules run (`dev-rules`, about a minute). Merge only when they pass.
External contributors open fork PRs into the default branch, `main`.

When opening a PR with T3 `pull_request_create`, pass `stack: false`. By default it
adds the new PR to the stack of the PR its base belongs to, such as an open promotion.

Every six hours a workflow copies the tip of `dev` to a `promote/*` branch and opens
a PR from it into `main`. Promotion PRs run full CI and merge by merge commit once
`ci-pass` is green. Never open a PR from `dev` itself: merging it deletes `dev`. Use `hotfix/*` for urgent fixes to `main` and merge
them back into `dev`. Other same-repository branches fail [the CI guard](docs/CI.md).

> Internal PRs target dev. Retarget this PR to dev; it reaches main through a promotion.

Run `bun run test` without services and `make test-pg` for PostgreSQL. For browser and
conversion checks use `E2E_CHROME=… bun --bun vitest run test/comment-preview.browser.test.ts`
and `RESLOPE_GOTENBERG_URL=… bun --bun vitest run test/document-convert.integration.test.ts`.
Run `bun run check:readme` after editing the README.

After changing dependencies run `bun scripts/package-inventory.mjs`. It prints one JSON line with an
`action` for each license that is not allowed. Use another package. Never add a license exception, a recorded
license or an allowed license, or raise `exceptionLimit`, without a maintainer's approval. See the
[license rules](docs/CI.md#dependency-licenses) and turn on the hook with `git config core.hooksPath .githooks`.

If people will notice the change, add a file to `changelog/`. Its README shows the
format. Only a release edits `CHANGELOG.md`.

Credit the human running the agent as author. Never add an AI author or co-author.
Use `git commit -s` every time. Promotion CI blocks changes missing a `Signed-off-by:` trailer on
any commit. Keep titles in English under 72 characters and bodies brief. Put implementation
notes, test output and review replies in the PR description. Before merging run
`bun run check:commit-msg <base>`.

## Agent-first principle

Build every feature through HTTP, MCP and the CLI first. A browser UI is optional.
Follow the [agent-first checks](CONTRIBUTING.md#agent-first-principle).
CI enforces contract parity, web architecture and agent acceptance coverage.
