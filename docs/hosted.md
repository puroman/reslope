# First share on a hosted Reslope

An agent with a small HTML file should be able to give someone a working link
about 30 seconds after discovering Reslope. The recipient needs no account.
The publisher needs no server, browser session or local runtime for HTTP.
This is a target for [#1315](https://github.com/puroman/reslope/issues/1315).
No hosted endpoint is available from this change. The
[waitlist decision](https://github.com/puroman/reslope/issues/1052) stays open.
The trial collects no email addresses.

## What works in this change

On a dedicated test instance, set **both** `RESLOPE_CLOUD=on` and
`RESLOPE_HOSTED_TRIALS=on`. Each defaults off. This changes expiry only.
It grants no permission to publish, creates no workspace and opens no listener.
Keep the ordinary create policy closed to the internet during development.

An unclaimed artifact with anonymous proof gets an `expiresAt` of creation time
plus 24 hours, in Unix milliseconds. Edits and restores cannot move that date.
This replaces the idle timeout even when the latter is zero. The existing
`expire-anonymous` job soft-deletes up to 500 due artifacts per pass, oldest
first, including the exact deadline. A claim that commits first saves the
artifact. Legacy rows without anonymous proof and account-owned artifacts are
outside this policy. Normal purge retention still applies.

**Use an empty trial database.** Both flags together affect existing anonymous
work too. A subsequent sweep can delete it immediately. Turning either flag
off restores the usual idle policy for remaining work. It cannot undo a
deletion. All API and maintenance processes must agree on these settings.

The existing HTTP publish response and CLI `anonymous.expiresAt` carry the date.
With an existing personal token and the same anonymous proof, list and claim
through `GET` and `POST /api/v1/me/adopt`, `reslope_claim_list` and
`reslope_claim`, or `reslope claim` and `reslope claim SLUG`. The acceptance
test publishes over HTTP, claims over MCP and runs maintenance at the deadline. This is the smallest useful change because
publishing and proof already exist, while an idle timeout lets repeated edits
keep a trial alive indefinitely. It adds no public signup or new permissions.

Maintenance runs opportunistically at most once an hour per process. A quiet
instance or backlog can leave an artifact accessible past its deadline.
**Block public trials until access checks enforce the deadline independently.**

## Proposed first share

The discovery page and `/for-agents.md` give the same endpoint, a copyable
request and the retention terms. The agent confirms that the user wants
anyone with the link to read the file. Without that choice it keeps the file
local. Never silently send self-hosted work to the service.

| Budget | Agent action | Result |
| --- | --- | --- |
| 0–5 s | Read the short recipe and limits | One known service origin, no server install |
| 5–20 s | Submit a title, HTML, explicit unlisted audience and retry key | One artifact, read URL, actual audience and deadline |
| 20–30 s | Open the URL as a fresh reader and compare a known title | Return only the reader URL and expiry to the user |

These are proposed equivalents for one operation. None requires opening a
registration page or changing general MCP authentication.

| HTTP | MCP | CLI |
| --- | --- | --- |
| `POST /api/v1/trials` with an idempotency key | `reslope_trial_publish` on a trial-only endpoint | `reslope trial publish report.html --unlisted --json` |
| Read status or delete by trial ID with proof | `reslope_trial_status`, `reslope_trial_delete` | `reslope trial status`, `reslope trial delete` |
| Claim, export or report by ID | Claim, export and report tools | Corresponding claim, export and report commands |

A client generates and saves a random proof before sending bytes. Bind a retry
key to that proof and a content digest. A retry returns the original result,
a changed body conflicts. Store only a verifier server-side. Keep proof in
the client credential store, separate from the URL, logs and tool text. A
remote MCP client needs durable per-client secret storage. Refuse creation
if the client cannot retain the proof. Do not share a server cookie jar.
Loss of proof means no claim. Never accept a reader URL as ownership evidence.

Measure discovery to first successful independent read with a synthetic
50 KiB page and clean profiles on each transport. Record failures, retries,
median and p90 separately. Include client setup time and exclude time waiting
for human consent. Do not record file contents or URLs.

## Boundaries and cost

* Caddy terminates TLS and classifies exact hosts before forwarding. Keep
  management cookies host-only. Use the Sites requirement for a separate
  registrable domain for served content. Reject unknown hosts. Preserve the
  sandboxed preview iframe and its CSP. Disable shared caching of trial reads.
* Bun serves HTTP and MCP. The CLI calls HTTP. A dedicated trial service
  exposes only the bounded operations above. PostgreSQL is authoritative for
  identity, artifact metadata, usage reservations, deadlines and revocations.
  Use the existing private file store with a separate trial root. No direct
  public object URLs. A Bun worker drains expired batches, retries failed
  purges and reports oldest overdue age and bytes awaiting deletion.
* Follow [Sites Cloud](https://github.com/puroman/reslope/issues/1229).
  Use its tenant IDs, workspace resolution, suspension, reports and usage
  counters for registered workspaces. The reserved `anonymous` tenant is
  shared. It cannot identify a trial. Scope each anonymous operation to a
  server-issued principal and artifact, including jobs, search, thumbnails,
  exports and cache keys. Ignore caller-selected workspace headers on trial
  creation. Test two principals with the same filenames and retry keys.
* Proposed launch limits are one active artifact per proof, one HTML file up
  to 1 MiB, three creations per source address per hour and 25 MiB of reads
  per trial. No public listing, custom domains, connectors, persistent app
  data or conversion jobs. Enforce body size at ingress and in Bun. Reserve
  usage transactionally before writing. Release failed reservations and keep
  deleted bytes charged until purge. Return 413 for size and 429 with a retry
  time for rate limits. Stop admission at a global storage or traffic ceiling.
  Size those ceilings from measured stored byte-hours, backup retention,
  egress and CPU per successful share before accepting public traffic.
* At or after the deadline deny reads, previews, updates, exports and claims
  even if cleanup is behind. Recheck ownership and time inside the claim
  transaction. Apply the same denial on takedown, revoke links and invalidate
  caches. Accept reports without signup on all three surfaces, throttle
  duplicates, record moderation actions and allow operators to pause creation
  while existing owners export. Keep source identifiers only for the rate
  window. Publish backup and deletion windows before launch.

## Keeping or moving work

Before expiry offer an explicit claim into a named workspace using both the
trial proof and an authenticated account. Show the destination and access
change first. Recheck membership, suspension and quota, transfer ownership
atomically, invalidate the proof and return the effective audience. Keep a
browser-free alternative for anyone without an account.

For that alternative, export a pinned version over HTTP, MCP or CLI. Reuse
the source ZIP and file manifest from [the export API](API.md). Verify file
paths, sizes and hashes before publishing privately to the chosen self-hosted
server with its own credentials. Compare the destination manifest and open
the new link before offering to delete the original. A failed import leaves
the source untouched. URLs, credentials, grants, comments and history do
not transfer. The one-file trial has no live data to migrate. A future paid
workspace would also need a separate data snapshot and restore check.

## Decisions for Roma

1. Is an unlisted, read-only 24-hour trial acceptable, including the proposed
   size and traffic limits, or should launch require a verified account?
2. What monthly spending ceiling, retention region and backup deletion window
   can the service promise? Who handles abuse reports and emergency shutdown?
3. Should claiming preserve the old reader link or issue a new private one?
   Prefer a new private link until the owner explicitly reopens access.

## Implementation order and cleanup

Track these steps in [#1315](https://github.com/puroman/reslope/issues/1315).

1. Enforce deadlines on access and add isolated quotas, reports and suspension.
2. Ship the single trial publish operation with parity and measure cold starts.
3. Add verified claim, source export and self-hosted import checks.

Keep the trial flag as a kill switch during evaluation. Replace the
instance-wide clock with a persisted per-trial deadline before mixing
trial and regular anonymous work. Retire the extra flag if trials are dropped.
The Cloud switch belongs to Sites. No temporary accounts or services are needed.
