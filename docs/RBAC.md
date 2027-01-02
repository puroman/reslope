# Access and permissions

Who may open an artifact, who may change it, and how to give or take access.

The decision is made in `src/lib/access` ([README](../src/lib/access/README.md)). Creating and
changing links lives in `src/lib/sharing` ([README](../src/lib/sharing/README.md)). Roles and grants
live in the database, so a change counts from the next request, on every server.

## Accounts, workspaces and artifacts

- An account can belong to several workspaces. The API calls a workspace a tenant. One of them is the
  account's default for new artifacts.
- An artifact belongs to one workspace and has at most one owner. Being a member of the workspace does
  not open its artifacts.
- `init` is the first workspace, where every new account starts. `anonymous` holds artifacts made without an account. Nobody can
  be a member of it.
- A guest is an account outside `RESLOPE_ALLOWED_EMAIL_DOMAINS`. Guests can keep private artifacts and
  share them with named people. They cannot join a workspace or receive a role.

## Roles

| Role | Read and edit | Sharing, rename, roll back, lifecycle, official version, members | Administrators, transfer, delete |
| --- | --- | --- | --- |
| Platform administrator | Yes | Yes | Yes |
| Workspace administrator, with a reason | Yes | Yes | Yes |
| Owner | Yes | Yes | Yes |
| Artifact administrator | Yes | Yes | No |
| Editor | Yes | Yes | No |
| Commenter | Read and comment | No | No |
| Viewer | Read | No | No |

- Once an artifact is served on its own host name or on the domain for public shares, only its owner and administrators can
  change what the public sees there (`site.publish`). Editors still upload versions. See [Sites](SITES.md).
- Owners, administrators and editors can open every version. Commenters and viewers can open the latest
  and the official version.
- A role can go to one member of the artifact's workspace, to the whole workspace, or to everyone.
  Everyone can be a viewer, commenter or editor. Visitors who are not signed in only read.
- If several roles apply, the strongest one counts.
- A grant to everyone does not list the artifact on Discover.
- Viewers and commenters can usually edit too. See [editing by viewers](#editing-by-viewers).
- Workspace administrators have no special access until they send a reason, and every use is recorded.
  See [management access](#management-access).

## Can use app

With the main link set to private, open **Share → Can use app**, enter one email address and
send the invitation link yourself. The person has seven days to accept. They sign in with
the invited verified address, check the account and choose **Join app**. A forwarded link
alone gives no access. The server must allow sign-in for that address, including for guests.

Joining adds the app to **Shared with me** and opens its regular address. It grants reader
access and `interact` on this app's data, subject to its rules. It grants no workspace membership,
content editing or control of sharing. Other roles and the main link still apply independently.
Membership lasts until revoked or left. Removing someone from the workspace alone does not
end a separate invitation.

A manager can revoke an invitation or membership in **Share**. **Stop all sharing** ends both.
A participant can choose **Share → Leave app**. The old invitation stops working. Records remain.
Previously shared summaries may remain visible. Export, unshare or delete them before leaving.

The CLI offers `reslope access app invite SLUG EMAIL`, `list SLUG`, `revoke SLUG INVITE_ID`,
`join ADDRESS` and `leave SLUG` under the same command. [HTTP operations](API.md#use-a-private-app)

## The main link and share links

`/s/<slug>` is the main link. It can be open to nobody else, the workspace, signed-in people, people
with a passcode or anyone, and it can be listed on Discover.

`/v/<token>` is a share link. An artifact can have many. Each has:

| Field | Values |
| --- | --- |
| `policy` | `public`, `login`, `people` (named people) or `passcode` |
| `mode` | `view`, `comment` or `edit`. Commenting and editing need sign-in. |
| `versionId` | `null` follows the latest version. A version ID fixes the link to that version, and then `edit` is not possible. |
| `expiresInDays` | 7, 30 or 90. Without it, the link does not expire. |

- A link adds to what you can already do. It never takes anything away, with one exception:
  [artifact data](#artifact-data).
- An edit link allows changing the content and nothing else.
- A visitor through a fixed link sees only that version, unless they also have access of their own.
- Revoking a link is final. Create a new one instead.
- API clients send the token in the `X-Artifact-Share` header.

`PATCH /api/v1/artifacts/<slug>/shares/<id>` accepts `expectedRevision`. A stale number returns 409 with
`share_revision_conflict`. A revoked link returns 409 with `share_revoked`.

### Editing by viewers

By default, a signed-in person whom the main link admits can also edit the content. The first choice
that exists counts:

1. the artifact's own, under **Share → People who open this link**
2. the workspace's, set with `reslope workspace defaults set WORKSPACE --viewers edit` or `view`
3. the server's, set with `reslope admin config set defaultViewerAccess=view` or `RESLOPE_DEFAULT_VIEWER_ACCESS` (`edit` or `view`)

Unlike the other defaults, a change here also applies to existing artifacts without a choice of their own.

- They can change files and read the source. They cannot open old versions, roll back, rename, share,
  delete, run connectors or change the artifact's capabilities, such as its data rules.
- They cannot link a version to a comment thread as its result.
- Every edit is a new version with its author's name, and the owner can roll it back. It counts toward
  the owner's storage.
- Guests and people who are not signed in never get this. A passcode does not give it either.
- A viewer or commenter role on an artifact whose main link does not admit that person stays as it is.
- Edited code runs in the sandbox for the next reader, with that reader's access to the artifact's data.
  If strangers can sign in to your server, set the server default to `view`.

### Where the main link gets its setting

New artifacts start with your own default from **Settings → New artifacts**, or else the default of the
workspace, or else that of the server. A change to a default does not touch existing
artifacts.

You can also share a folder or your whole collection with `reslope folders share`
([details](../cli/README.md#share-a-folder-or-the-whole-library)). It first shows what will change. Your own
artifacts in it then follow its setting, until you choose another one for a single artifact. A folder wins
over the collection. When you stop sharing, they go back to the next setting that applies, which is not
always private.

## Management access

A workspace administrator opens or changes someone else's artifact by sending `X-Management-Reason`, up
to 500 characters. Set `X-Management-Reason-Encoding: percent` if the reason is percent-encoded. This
works only in a browser session, and the website does not ask for a reason. With a token they can only
[see and change who can open it](API.md#administer-a-server). The access and its reason go into the
audit log.

From the browser session this includes a download, at `/api/v1/artifacts/<slug>/download` and `/export`.
No page and no command offers it to them. Whoever may change who opens an artifact can also let themselves in, so
refusing it would protect nothing.

A server administrator can also [download and share any artifact](API.md#administer-a-server) with a
token that was approved for it, at addresses of their own.

Platform administrators are the accounts in `RESLOPE_ADMIN_EMAILS` and the holder of
`RESLOPE_PUBLISH_API_TOKEN`. Only they can create, disable or restore a workspace. While a workspace is
disabled, none of its artifacts open, public ones included.

## Artifacts made without an account

The browser that made the artifact can manage it, and so can anyone with its edit token. With
`RESLOPE_ANONYMOUS_SITES=read-only` they can only read it until somebody signs in and claims it.

Signing in does not claim anything by itself. Claim artifacts in **Settings**, under **Made in this
browser**, in the same browser. This removes the edit token for good. If the browser is gone, a
platform administrator can assign an owner.

## Ownership and membership

- An owner can transfer an artifact to an active member of the same workspace, not to a guest. An owner
  cannot simply give it up.
- Somebody who still owns artifacts in a workspace cannot be removed from it. The same goes for their
  default workspace.
- Removing a member also removes their roles on artifacts in that workspace. Share links that name them
  keep working until you change them.
- The last active administrator of a workspace cannot be removed or demoted.

## What is checked when

- Every write from a browser must come from the same site. A valid token in a header is the exception.
- Publishing checks access again after the files are stored, in the same transaction that makes the new
  version visible. Revoking a token or role in the meantime stops the publication.
- Such transactions run one at a time across all servers. That makes the order of revoking and publishing
  certain, and it limits how many changes per second an installation can handle.
- Tokens act for the account that made them and hold no roles of their own. An OAuth connection can be
  limited to reading.

### Previews

An uploaded page runs in a sandbox and never gets a session, a share token or an edit token. Its files
are served under an encrypted key that is valid for 30 minutes, for one version and for reading only.
Each request with the key checks again that the person, link or token behind it still has access.

The secret behind these keys is created on first start and stored in the database.
`RESLOPE_PREVIEW_SIGNING_SECRET` only sets its first value. Rotate it with `reslope admin preview-key rotate`
to end all open previews.

## Artifact data

[Shared data](ARTIFACT-DATA.md) has its own levels.

| Who | Level |
| --- | --- |
| Owner | `owner` |
| Administrators and editors | `admin` |
| Workspace members who can open the artifact, or people who joined this app | `interact` |
| Other commenters, viewers, guests, people from outside and people who are not signed in | `view` |

Opening the artifact through a view, comment or fixed link gives `view` for that visit, whatever your
role is. The artifact can set stricter rules, and writing always needs at least `interact`.

## Audit log

Changes to artifacts, administrator actions and changes to access are recorded in `audit_log`,
`admin_log` and `rbac_audit`. Deleting an artifact does not delete its records.

They are kept forever unless you set a number of days, with `RESLOPE_AUDIT_RETENTION_DAYS` or
`reslope admin config set auditRetentionDays=90`. The second one wins. Old records are removed by the
hourly [maintenance](../SELFHOST.md#maintenance), or at once with `reslope admin maintenance run
prune-audit`. Removed records do not come back when you raise the number.

## HTTP API

Lists return up to 50 rows and `nextCursor`. Pass it back as `cursor`.

| Request | Purpose |
| --- | --- |
| `GET /api/v1/workspaces` | Your workspaces. Platform administrators see all. |
| `POST /api/v1/workspaces` | Create one: `{slug, name, adminEmail}` or `{slug, name, adminUserId}`. Platform administrators only. |
| `GET, PATCH /api/v1/workspaces/<id>` | Its artifacts and latest records (200 each); change `name` or, as a platform administrator, `disabled`. The slug is permanent. |
| `GET, PUT /api/v1/workspaces/<id>/members` | List members. Add by verified email with `{email, role}` (409 for an existing member). With `{email, userId, role}` only that account is added, and only if it has verified the address (404 otherwise); this needs the feature `exact-account`, and other servers ignore `userId` here. An ID alone never adds anybody. The answer names the account in `userId`. Use `{userId, role}` to change or remove an existing member (404 if absent). Use `admin` or `member` for roles and `null` for removal. |
| `GET /api/v1/authorization/resources` | What you can manage: `type=site` or `tenant`, optional `q` |
| `GET /api/v1/authorization/subjects` | Who can get a role: `resourceType`, `resourceId`, `type`, `q`. An app needs `artifacts:write` |
| `GET /api/v1/authorization/roles` | Roles you can give: `resourceType`, `resourceId`, `subjectType` |
| `GET, POST /api/v1/authorization/bindings` | List grants of a resource; add `{resource, subject, roleId}` |
| `PATCH, DELETE /api/v1/authorization/bindings/<id>` | `{roleId, expectedRevision}`; `{expectedRevision}` |
| `GET /api/v1/authorization/effective` | What you can do with a resource, and why |
| `GET, PUT /api/v1/artifacts/<slug>/sharing` | The main link: `{visibility}`, `{viewerAccess}` or both. `viewerAccess` is `inherit`, `edit` or `view`. Optional `expectedRevision` |
| `GET, PUT /api/v1/workspaces/<id>/viewer-access` | The workspace default: `{viewerAccess}` |
| `GET, POST /api/v1/artifacts/<slug>/shares` | Share links |
| `PATCH, DELETE /api/v1/artifacts/<slug>/shares/<id>` | Change or revoke one |
| `POST /api/v1/artifacts/<slug>/ownership` | Transfer: `{email}` |
| `GET /api/v1/me/adopt` | List this browser's unclaimed artifacts |
| `POST /api/v1/me/adopt` | Claim the listed artifacts with `{tenantId, accountId, siteIds}`. Token clients can omit `accountId` and `siteIds`. |

- Agents use the MCP tools `reslope_access_explain`, `reslope_access_managed`, `reslope_access_people`,
  `reslope_access_roles`, `reslope_access_candidates`, `reslope_access_grant` and `reslope_access_revoke`
  for everything under `/authorization/`, with the same rights.
- `resource` is `{type, id}` with `site` or `tenant`. `subject` is `{type: "user" or "tenant", id}` or
  `{type: "everyone"}`. `roleId` is `viewer`, `commenter`, `editor` or `site-admin` for an artifact and
  `tenant-admin` for a workspace.
- Giving the same role twice changes nothing. Giving a different one needs `PATCH`. A stale
  `expectedRevision` returns 409.
- `GET` of `sharing` names the `revision` of the main link. Send it back as `expectedRevision`, and a change is
  refused with 409 if the link, who may edit through it, or the owner changed in between. This needs the feature
  `sharing-confirmation`; other servers answer 400.
- The browser sends the `accountId` shown when you confirm the claim. If it is missing or the
  signed-in account has changed, the request returns 409 and nothing moves. Only listed IDs still owned
  by this browser move. Token clients that omit `siteIds` claim all eligible artifacts in the browser.
- To create an artifact in another workspace, send `X-Artifact-Tenant`, or use `tenant_id` in MCP or
  `--tenant` in the CLI, which also takes the slug. Only a signed-in member can: with the operator token or without
  an account the request is refused with 403, and nothing is published.
