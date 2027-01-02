# Branches and CI

External contributors send fork PRs to `main`, the default branch. Internal
work branches from `dev` and returns there by PR. Run the [local checks](../CONTRIBUTING.md#verify-the-affected-components)
first. A PR into `dev` runs only the design rules, which take about a minute.
Everything else runs on the way into `main`. Pushes to `dev` start no CI.

| Workflow | When it runs |
| --- | --- |
| Check and Design | PRs into `main`, pushes to `main` and manual dispatch |
| Design rules on dev | PRs into `dev`. GitHub does not wait for it, so wait before you merge |
| Local library of the desktop app | PRs into `main` matching [desktop paths](../.github/workflows/desktop-postgres.yml), dispatch and reusable calls |
| Desktop app on macOS | PRs into `main` changing packaging or desktop workflows, and dispatch |
| [Desktop app for a release](releasing.md) | Version tags (`v*`) and manual dispatch |
| Retry a release | After a release run that failed, up to twice |
| Test failure issues | Reports failed push runs on `main` |
| Issue hygiene | Issue and comment events, weekly schedule and manual dispatch |
| Promote dev | Every six hours at minute 17 UTC or manually from `main` |

Opening, reopening, updating the head or retargeting a PR into `main` runs
the applicable checks. Title and body edits skip the jobs in an isolated
concurrency group. Their skipped gate is called `metadata-only`, so those
edits cannot replace a `ci-pass` result or cancel a running check.

## Hotfixes

A PR from `hotfix/<name>` in this repository into `main` has a short check: the
static job and the unit tests that the change can reach. It skips postgres,
electron and integration. The push to `main` after the merge runs everything,
and Test failure issues reports what fails there. Of the Design checks only
website waits for that push.
Use it for small, urgent fixes only, and merge `main` back into `dev` afterwards.

## Merging into main

GitHub requires a PR, a green `ci-pass` and a merge commit. Check requires
static, unit, postgres, electron and integration to succeed. A skipped job
fails the gate, except the three that a hotfix skips. Design and the desktop builds report separately.

The gate accepts a known fork or a same-repository head named
`promote/<name>` or `hotfix/<name>`. Missing head repositories fail closed.
A PR from `dev` itself fails, because merging deletes the head branch.
Retarget internal feature PRs to `dev`. Merge urgent hotfixes back into `dev`.

## Dependency licenses

`bun run check:licenses` in the static job fails when a package in `bun.lock`
or `cli/bun.lock` has a license more restrictive than MIT. It reads licenses
from installed packages and asks the npm registry about the others, such as
builds for other platforms. It never trusts the recorded inventory, and a failed
lookup fails the check.

- [license-policy.json](../config/license-policy.json) holds the allowed SPDX
  IDs, licenses recorded by hand for one exact version and `exceptionLimit`.
- [license-exceptions.json](../config/license-exceptions.json) holds the approved
  exceptions. Each has one package pattern, one license, a reason and an issue.
  A `*` can only end a pattern. An exception that no package needs fails.

One allowed branch of an `OR` is enough. Every part of an `AND` must be allowed.
Empty, unknown and malformed licenses fail. Each violation is one JSON line on
stderr with `code`, `package`, `license`, `scope` and `action`. After a dependency
change, run `bun scripts/package-inventory.mjs` to update the inventory.

PRs into `dev` do not run this check. `bun install` turns on a
[pre-commit hook](../CONTRIBUTING.md#dependency-licenses) that catches violations
before the promotion to `main`.

## Promotion

When `dev` is ahead, Promote dev creates `promote/<UTC date-time>` at its tip,
opens a PR from that branch into `main` and requests merge-commit auto-merge.
It reuses an open `promote/*` PR whose head is the tip of `dev`. If `dev` has
moved on, it opens a new PR, then closes the older timestamped ones and deletes
their branches. Named branches such as `promote/<name>` stay open.

GitHub Actions needs permission to create PRs. GitHub can also refuse to let
the workflow token create a branch when `dev` changes workflow files. In either
case a maintainer can push a `promote/<name>` branch at the tip of `dev` and
open the PR. The next run reuses it. Check the workflow log for permission
errors and resolve conflicts before merging.

A token-created PR can require approval to run CI. If Check has no active
run or completed `ci-pass` for that head, promotion dispatches Design, Linux
desktop, macOS and Check on the promotion branch. Each tests its dispatched commit, so the
gate reports on the PR head. Dispatch skips the PR source guard. A failed
gate needs a new commit. A regular PR run tests the proposed merge instead.

## Workflow reference

Run `bun run ci:docs` after changing workflows or Dependabot schedules.
The static job checks this section before installing dependencies.

<!-- ci-docs:start -->

| Workflow | Triggers and filters | Jobs and runners | Matrix by job |
| --- | --- | --- | --- |
| [Agent parity report](../.github/workflows/agent-parity-report.yml) | cron `0 6 * * 1`<br>`workflow_dispatch` | `report` → `ubuntu-latest` | — |
| [Check](../.github/workflows/check.yml) | `workflow_dispatch`<br>`push` branches `main`<br>`pull_request` branches `main`<br>types `opened`, `synchronize`, `reopened`, `edited` | `static` → `ubuntu-latest`<br>`unit` → `ubuntu-latest`<br>`postgres` → `ubuntu-latest`<br>`electron` → `ubuntu-latest`<br>`integration` → `ubuntu-latest`<br>`ci-pass` → `ubuntu-latest` | `unit` → shard `1`, `2`, `3`, `4`<br>`postgres` → shards `1/4 2/4`, `3/4 4/4`<br>`electron` → include `{"group":"links 1","ignore":"**/{electron,local-screens,send,sign-in}.test.mts","part":"1/3"}`, `{"group":"links 2","ignore":"**/{electron,local-screens,send,sign-in}.test.mts","part":"2/3"}`, `{"group":"links 3","ignore":"**/{electron,local-screens,send,sign-in}.test.mts","part":"3/3"}`, `{"group":"window","ignore":"**/{local-screens,open,send,sign-in}.test.mts"}`, `{"group":"sign-in","ignore":"**/{electron,local-screens,open,send}.test.mts"}`, `{"group":"local","ignore":"**/{electron,open,sign-in}.test.mts"}`<br>`integration` → group `server`, `clients`, `mobile` |
| [Design](../.github/workflows/design.yml) | `workflow_dispatch`<br>`pull_request` branches `main`<br>types `opened`, `synchronize`, `reopened`, `edited`<br>`push` branches `main` | `rules` → `ubuntu-latest`<br>`components` → `ubuntu-latest`<br>`panels` → `ubuntu-latest`<br>`website` → `ubuntu-latest` | — |
| [Desktop app on macOS](../.github/workflows/desktop-mac.yml) | `workflow_dispatch`<br>`pull_request` branches `main`<br>types `opened`, `synchronize`, `reopened`, `edited`<br>paths `apps/desktop/package/**`, `.github/workflows/desktop-*.yml` | `build` → `./.github/workflows/desktop-postgres.yml` (runners `["macos-15"]`) | — |
| [Local library of the desktop app](../.github/workflows/desktop-postgres.yml) | `workflow_dispatch`<br>`workflow_call`<br>`pull_request` branches `main`<br>types `opened`, `synchronize`, `reopened`, `edited`<br>paths `apps/desktop/postgres/**`, `apps/desktop/keeper/**`, `apps/desktop/parts/**`, `apps/desktop/package/**`, `apps/desktop/src/local/**`, `apps/desktop/src/agents/**`, `scripts/archive/**`, `scripts/local-server.mjs`, `scripts/agent-bridge.mjs`, `cli/src/mcp.ts`, `scripts/runtime-notices.mjs`, `src/content/**`, `public/**`, `skills/**`, `package.json`, `bun.lock`, `.github/workflows/desktop-*.yml` | `build` → `${{ matrix.runner }}` | `build` → runner `${{ fromJSON(inputs.runners \|\| inputs.commit && '["ubuntu-24.04", "ubuntu-24.04-arm", "windows-2022", "macos-15"]' \|\| '["ubuntu-24.04", "ubuntu-24.04-arm", "windows-2022"]') }}` |
| [Desktop app for a release](../.github/workflows/desktop-release.yml) | `push` tags `v*`<br>`workflow_dispatch` | `check` → `ubuntu-24.04`<br>`build` → `./.github/workflows/desktop-postgres.yml` (runners `${{ needs.check.outputs.release != 'true' && '["macos-15"]' \|\| '' }}`)<br>`sign` → `macos-15`<br>`gather` → `ubuntu-24.04`<br>`publish` → `ubuntu-24.04` | — |
| [Design rules on dev](../.github/workflows/dev-rules.yml) | `pull_request` branches `dev` | `dev-rules` → `ubuntu-latest` | — |
| [Issue hygiene](../.github/workflows/issue-hygiene.yml) | `issues` types `opened`, `reopened`, `transferred`, `edited`, `labeled`, `unlabeled`, `milestoned`, `demilestoned`, `closed`<br>`issue_comment` types `created`, `edited`<br>cron `0 6 * * 1`<br>`workflow_dispatch` | `hygiene` → `ubuntu-latest` | — |
| [Promote dev](../.github/workflows/promote.yml) | cron `17 */6 * * *`<br>`workflow_dispatch` | `promote` → `ubuntu-24.04` | — |
| [Retry a release](../.github/workflows/release-retry.yml) | `workflow_run` workflows `Desktop app for a release`<br>types `completed` | `retry` → `ubuntu-24.04` | — |
| [Test failure issues](../.github/workflows/test-failure-issues.yml) | `workflow_run` workflows `Check`, `Desktop app on macOS`, `Local library of the desktop app`<br>types `completed`<br>branches `main` | `report` → `ubuntu-latest` | — |

[Dependabot](../.github/dependabot.yml)

- `bun` in `/`, `/cli` → `dev` — interval `cron`<br>cronjob `0 6 1,15 * *`<br>timezone `Europe/London`
- `github-actions` in `/` → `dev` — interval `cron`<br>cronjob `0 6 1,15 * *`<br>timezone `Europe/London`

<!-- ci-docs:end -->
