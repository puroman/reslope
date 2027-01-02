# Branches and CI

External contributors send fork PRs to `main`, the default branch. Internal
work branches from `dev` and returns there by PR. Run the [local checks](../CONTRIBUTING.md#verify-the-affected-components)
first. PRs to `dev` run only the release version check. Pushes to `dev` do not start CI.

| Workflow | When it runs |
| --- | --- |
| Check and Design | PRs into `main`, pushes to `main` and manual dispatch |
| Local library of the desktop app | PRs into `main` matching [desktop paths](../.github/workflows/desktop-postgres.yml), dispatch and reusable calls |
| Desktop app on macOS | PRs into `main` changing packaging or desktop workflows, and dispatch |
| Desktop app for a release | Version tags (`v*`) and manual dispatch |
| Release versions | PRs into `dev` and `main` |
| Publish CLI and MCP server | Manual dispatch from `main` with approval in `npm-publish` |
| Test failure issues | Reports failed push runs on `main` |
| Issue hygiene | Issue and comment events, weekly schedule and manual dispatch |
| Promote dev | Every six hours at minute 17 UTC or manually from `main` |

Opening, reopening, updating the head or retargeting a PR into `main` runs
the applicable checks. Title and body edits skip the jobs in an isolated
concurrency group. Their skipped gate is called `metadata-only`, so those
edits cannot replace a `ci-pass` result or cancel a running check.

## Publish the CLI and MCP server

The release command sets the root `package.json` version and copies it into `cli/package.json`
and both version fields in `server.json`. Every PR and Promote dev check these values.
Promotion reads the three files at the PR head without running code from `dev`.

Before the first run, create the GitHub environment `npm-publish` and require approval by
`puroman`. Allow deployments only from `main`. Leave self-review enabled if the reviewer also
starts the run. In the npm settings for `reslope`, add a GitHub Actions trusted publisher
with owner `puroman`, repository `reslope`, workflow `publish-cli.yml` and environment `npm-publish`.

After promotion, manually run **Publish CLI and MCP server** on `main`. Approve each job
when prompted. Both use GitHub OIDC. The first checks the versions, packs and tests the CLI,
then publishes the tested tarball with provenance. The second registers `io.github.puroman/reslope`.
If registration fails, retry only that job. Tags never trigger this workflow.

## Merging into main

GitHub requires a PR, a green `ci-pass` and a merge commit. Check requires
static, unit, postgres, electron and integration to succeed. A skipped job
fails the gate. Design and the desktop builds report separately.

The gate accepts a known fork or a same-repository head named `dev`,
`promote/<name>` or `hotfix/<name>`. Missing head repositories fail closed.
Retarget internal feature PRs to `dev`. Merge urgent hotfixes back into `dev`.

## Promotion

When `dev` is ahead, Promote dev opens or reuses a `dev` → `main` PR and
requests merge-commit auto-merge. The PR follows new commits on `dev`.
GitHub Actions needs permission to create PRs. If creation is disabled,
a maintainer can open the same PR. Check the workflow log for permission
errors and resolve conflicts before merging.

A token-created PR can require approval to run CI. If Check has no active
run or completed `ci-pass` for that head, promotion dispatches Design, Linux
desktop, macOS and Check on `dev`. Each tests its dispatched commit, so the
gate reports on the PR head. Dispatch skips the PR source guard. A failed
gate needs a new commit. A regular PR run tests the proposed merge instead.

## Workflow reference

Run `bun run ci:docs` after changing workflows or Dependabot schedules.
The static job checks this section before installing dependencies.

<!-- ci-docs:start -->

| Workflow | Triggers and filters | Jobs and runners | Matrix by job |
| --- | --- | --- | --- |
| [Agent parity report](../.github/workflows/agent-parity-report.yml) | cron `0 6 * * 1`<br>`workflow_dispatch` | `report` → `ubuntu-latest` | — |
| [Check](../.github/workflows/check.yml) | `workflow_dispatch`<br>`push` branches `main`<br>`pull_request` branches `main`<br>types `opened`, `synchronize`, `reopened`, `edited` | `static` → `ubuntu-latest`<br>`unit` → `ubuntu-latest`<br>`postgres` → `ubuntu-latest`<br>`electron` → `ubuntu-latest`<br>`integration` → `ubuntu-latest`<br>`ci-pass` → `ubuntu-latest` | `unit` → shard `1`, `2`, `3`<br>`electron` → include `{"group":"links","ignore":"**/{electron,sign-in,send}.test.mts"}`, `{"group":"sessions","ignore":"**/{local-screens,open}.test.mts"}` |
| [Design](../.github/workflows/design.yml) | `workflow_dispatch`<br>`pull_request` branches `main`<br>types `opened`, `synchronize`, `reopened`, `edited`<br>`push` branches `main` | `rules` → `ubuntu-latest`<br>`components` → `ubuntu-latest`<br>`panels` → `ubuntu-latest`<br>`website` → `ubuntu-latest` | — |
| [Desktop app on macOS](../.github/workflows/desktop-mac.yml) | `workflow_dispatch`<br>`pull_request` branches `main`<br>types `opened`, `synchronize`, `reopened`, `edited`<br>paths `apps/desktop/package/**`, `.github/workflows/desktop-*.yml` | `build` → `./.github/workflows/desktop-postgres.yml` (runners `["macos-15"]`) | — |
| [Local library of the desktop app](../.github/workflows/desktop-postgres.yml) | `workflow_dispatch`<br>`workflow_call`<br>`pull_request` branches `main`<br>types `opened`, `synchronize`, `reopened`, `edited`<br>paths `apps/desktop/postgres/**`, `apps/desktop/keeper/**`, `apps/desktop/parts/**`, `apps/desktop/package/**`, `apps/desktop/src/local/**`, `apps/desktop/src/agents/**`, `scripts/archive/**`, `scripts/local-server.mjs`, `scripts/agent-bridge.mjs`, `cli/src/mcp.ts`, `scripts/runtime-notices.mjs`, `src/content/**`, `public/**`, `skills/**`, `package.json`, `bun.lock`, `.github/workflows/desktop-*.yml` | `build` → `${{ matrix.runner }}` | `build` → runner `${{ fromJSON(inputs.runners \|\| inputs.commit && '["ubuntu-24.04", "ubuntu-24.04-arm", "macos-15"]' \|\| '["ubuntu-24.04", "ubuntu-24.04-arm"]') }}` |
| [Desktop app for a release](../.github/workflows/desktop-release.yml) | `push` tags `v*`<br>`workflow_dispatch` | `check` → `ubuntu-24.04`<br>`build` → `./.github/workflows/desktop-postgres.yml` (runners `${{ needs.check.outputs.release != 'true' && '["macos-15"]' \|\| '' }}`)<br>`sign` → `macos-15`<br>`gather` → `ubuntu-24.04`<br>`draft` → `ubuntu-24.04` | — |
| [Issue hygiene](../.github/workflows/issue-hygiene.yml) | `issues` types `opened`, `reopened`, `transferred`, `edited`, `labeled`, `unlabeled`, `milestoned`, `demilestoned`, `closed`<br>`issue_comment` types `created`, `edited`<br>cron `0 6 * * 1`<br>`workflow_dispatch` | `hygiene` → `ubuntu-latest` | — |
| [Promote dev](../.github/workflows/promote.yml) | cron `17 */6 * * *`<br>`workflow_dispatch` | `promote` → `ubuntu-24.04` | — |
| [Publish CLI and MCP server](../.github/workflows/publish-cli.yml) | `workflow_dispatch` | `npm` → `ubuntu-24.04`<br>`registry` → `ubuntu-24.04` | — |
| [Release versions](../.github/workflows/release-versions.yml) | `pull_request` branches `dev`, `main` | `versions` → `ubuntu-24.04` | — |
| [Test failure issues](../.github/workflows/test-failure-issues.yml) | `workflow_run` workflows `Check`, `Desktop app on macOS`, `Local library of the desktop app`<br>types `completed`<br>branches `main` | `report` → `ubuntu-latest` | — |

[Dependabot](../.github/dependabot.yml)

- `bun` in `/`, `/cli` → `dev` — interval `cron`<br>cronjob `0 6 1,15 * *`<br>timezone `Europe/London`
- `github-actions` in `/` → `dev` — interval `cron`<br>cronjob `0 6 1,15 * *`<br>timezone `Europe/London`

<!-- ci-docs:end -->
