# GitHub issues

Search open and closed issues first. [Report vulnerabilities privately](../SECURITY.md#reporting-a-vulnerability).
Use a plain English title describing the problem or outcome. Say what happens,
what should happen and how to check it. Use synthetic examples.
For features, explain the [agent-first workflow](../CONTRIBUTING.md#agent-first-principle).

From **1 February 2027**, start new community feature ideas in Discussions
under **Ideas**. Use **Q&A** for usage questions. Open an issue for agreed work.

## Triage

Reply to outside contributors within one working day. Review the full queue
on Mondays and Thursdays. Every open issue needs the following metadata.

- **Exactly one type** from `bug`, `enhancement`, `documentation`, `chore`,
  `test-flake` or `question`. Flaky tests use only `test-flake`.
  `security` is an optional flag alongside any type.
- **One or more areas** from `area:server`, `area:web`, `area:desktop`,
  `area:mobile`, `area:cli`, `area:mcp`, `area:site`, `area:self-hosting` or
  `area:ci`. The form selection adds the matching area. Resolve “Unsure” manually.
- **One milestone** from `v0.6.x`, `v0.7`, `Mobile (TestFlight / 1.0)` or
  `Backlog` for unscheduled work.
- **At most one priority**, mainly for bugs. Use `p0` for an outage, data loss
  or critical security problem, `p1` for important work needed soon and `p2`
  for minor, rare or cosmetic problems.

New issues start with `needs-triage`. Keep it while metadata is missing, labels
conflict or an epic has no children. For outside reports, a maintainer must
remove it after review. Only issues opened by an owner, member or collaborator
can clear automatically.

Choose one of five outcomes.

1. Accept the work. Use `planned` when agreed or Backlog while unscheduled.
2. Ask a specific question with `needs-info`. A reporter reply clears the flag.
   Follow up manually after 7 days without a reply. After 14 days from the
   request, close as not planned with a reason if still blocked on the answer.
3. Request a decision with `needs-decision`. Say who decides and what is open.
4. Mark `blocked` and link the dependency.
5. Close with evidence or a reason below. There is no general stale bot.

## Picking up work

- `good first issue` is a small, self-contained change for a newcomer.
- `good second issue` is a larger, scoped change for someone familiar with the repo.
- `help wanted` invites outside help on work that may require coordination.

Reslope's own agents leave both starter categories for outside contributors.
To claim an unclaimed starter, comment that you are starting and begin right
away. For other work, ask first and wait for agreement. After 7 days without
an update, check in. After 14 days without an update, release the claim.

## Templates

Copy the **task** template for individual work.

```md
What happens now:
What should happen:
How to verify and expected result:
```

For a **good first issue** or **good second issue**, complete the task template
with exact commands or manual steps and add both lines below before labeling.

```md
In scope and out of scope:
Files to change:
```

For an **epic**, add `epic` and use this template.

```md
Problem:
Goal:
Acceptance checks:
```

Track every task with GitHub's **Add sub-issue**. Copy the parent's areas and
milestone to each child or explain the exception in the child. Close the parent
only when all children are closed.

## Closing

Never close without evidence. Put `Closes #N` in a PR for work it completes
and `Refs #N` for related work. Start a closing comment with the matching form.

- **Completed** requires a merged closing PR or a comment explaining how and
  when. Start with `Fixed in`, `Fixed by`, `Resolved in` or `Resolved by`, then
  the change or reference and a date or version. Examples include
  `Fixed in #1234 (merged 30 Dec 2026), shipped in v0.5.1` and
  `Fixed by removing the stale entry on 2026-12-30`.
- **Not planned** requires a one-line reason such as `Not planned: outside the project scope`.
- **Duplicate** requires `Duplicate of #N` with the original number.

A missing note adds `needs-close-note`. A valid late explanation or reopening
clears it. The workflow never reopens issues or posts comments.

## AI agents

Follow the same rules. Verify the behavior or source, deduplicate against
issues and PRs, and disclose what AI did and what you checked in the issue
or PR. Link evidence before closing. Keep human authorship and sign-off.

## Rollout

The **Issue hygiene** Actions summary runs Mondays at 06:00 UTC and on demand.
First run it manually with **dry_run** checked. Review the proposed changes.
The default is report-only. To enable writes, a maintainer sets the repository
variable `ISSUE_HYGIENE_MODE` to `enforce` and runs again with **dry_run**
unchecked. Scheduled and manual runs sync [labels](../.github/labels.yml)
without deleting any. They never bulk-edit issues or audit past closures.

Separately, enable Discussions with Ideas and Q&A before the switch. Review
existing uses of `duplicate`, `invalid` and `wontfix`, record reasons on the
issues and retire those labels manually.
