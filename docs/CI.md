# Branches and CI

External contributors send fork PRs to `main`, the default branch. Internal
work branches from `dev` and returns there by PR. Run the [local checks](../CONTRIBUTING.md#verify-the-affected-components)
first. Neither pushes nor PRs to `dev` start CI.

| Workflow | When it runs |
| --- | --- |
| Check and Design | PRs into `main`, pushes to `main` and manual dispatch |
| Local library of the desktop app | PRs into `main` matching [desktop paths](../.github/workflows/desktop-postgres.yml), dispatch and reusable calls |
| Desktop app on macOS | PRs into `main` changing packaging or desktop workflows, and dispatch |
| Desktop app for a release | Version tags (`v*`) and manual dispatch |
| Test failure issues | Reports failed push runs on `main` |
| Issue hygiene | Issue and comment events, weekly schedule and manual dispatch |
| Promote dev | Every six hours at minute 17 UTC or manually from `main` |

Opening, reopening, updating the head or retargeting a PR into `main` runs
the applicable checks. Title and body edits skip the jobs in an isolated
concurrency group. Their skipped gate is called `metadata-only`, so those
edits cannot replace a `ci-pass` result or cancel a running check.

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
