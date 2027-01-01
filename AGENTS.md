# Working in this repository

Start with [CONTRIBUTING.md](CONTRIBUTING.md) for product goals, design and checks.
Follow the [issue rules](docs/ISSUES.md) and [AI agent rules](docs/ISSUES.md#ai-agents) when opening, triaging or closing issues.
Keep deployment-specific notes with the operator.

## While coding

- Follow `src/lib/retrieval`. Give each new set of product rules a guarded module and
  thin HTTP and MCP adapters. Add a forbidden import example to `bun run check:architecture`
  for each module. Never weaken a guard to pass the check.
- Display uploads only inside the sandboxed preview iframe. Never relax its CSP.
  Check every user path with `safeRelativePath`. For sandbox, path and API limits
  see `src/content/publish-skill.md`, served as `/for-agents.md`.
- Wrap interface text in `t("English")`. Write server and API errors in plain English.
- Every metadata or storage backend needs an environment-gated integration test
  like `test/*.integration.test.ts`. PostgreSQL remains the only production metadata store.

## Before handoff

Target the default branch, `dev`, for all pull requests from people and agents.
Only release promotions and hotfixes go to `main`, which requires a pull request,
a green `ci-pass` and a merge commit. For PRs into `main`, `ci-pass` accepts only
`dev` or a branch in this repository starting with `promote/` or `hotfix/` followed
by a name. Promote `dev` to `main` and merge hotfixes back into `dev`.

Run `bun run test` without services and `make test-pg` for PostgreSQL. For browser and
conversion checks use `E2E_CHROME=… bun --bun vitest run test/comment-preview.browser.test.ts`
and `RESLOPE_GOTENBERG_URL=… bun --bun vitest run test/document-convert.integration.test.ts`.
Run `bun run check:readme` after editing the README.

If people will notice the change, add a file to `changelog/`. Its README shows the
format. Only a release edits `CHANGELOG.md`.

Credit the human running the agent as author. Never add an AI author or co-author.
Use `git commit -s` every time. CI blocks PRs missing a `Signed-off-by:` trailer on
any commit. Keep titles in English under 72 characters and bodies brief. Put implementation
notes, test output and review replies in the PR description. Before merging run
`bun run check:commit-msg <base>`.
