# HTTP API

Everything Reslope does is available over HTTP. The web app, the command line and MCP use the same addresses.

- **Sign in** with `Authorization: Bearer <token>`. Get a token with the device sign-in below or in **Settings → Apps and tokens**. Agents should read [`/for-agents.md`](../src/content/publish-skill.md) on their server, which has complete examples.
- **Subpath:** if the server runs under a path such as `/hub`, put it before every address.
- **Request and answer formats** are in the OpenAPI file. Generate it with `bun run generate:openapi`.

## Versions

The number in `/api/v1` is the API version. Every answer from the API has a `Reslope-Api-Version` header, and `GET /api/v1/instance` lists all versions the server speaks in `apiVersions`. A version the server doesn't speak gets a 404 with `code: "api_version_unsupported"` and the same list, so an app can ask for an update instead of failing later.

Within a version, public addresses stay, and answers can gain fields. Ignore fields you don't know.

### What a server can do

`GET /api/v1/instance` also has the server's `release` and a list of `features`. A feature is something that 0.3.0 could not do and that an app needs to know about before it offers it:

| Name | What you can rely on |
| --- | --- |
| `admin-download` | `GET /api/v1/admin/artifacts/<slug>/download` gives an administrator any artifact for a recorded reason, also with a personal token that has the scope `artifacts` |
| `admin-sharing` | At `sharing`, `main-sharing`, `shares` and `bindings` under `/api/v1/admin/artifacts/<slug>/` an administrator sees and changes who can open any artifact, for a recorded reason. A personal token needs the scope `artifacts` |
| `app-session` | `POST /api/v1/auth/app-session` opens a web session for the built-in client `reslope-app`, which signs in through the browser and returns to `127.0.0.1` or `[::1]` |
| `app-sign-in-phone` | Sign-in for `reslope-app` may also return to exactly `dev.reslope.app:/signed-in` |
| `comments-overview` | `GET /api/v1/artifacts/<slug>/comments/overview` gives the totals of the open threads, and where the 300 most recently updated ones are. `versionId` is required |
| `exact-account` | `PUT /api/v1/tenants/<tenantId>/members` and `POST /api/v1/admin/artifacts/<slug>/owner` take `userId` beside `email`, and refuse if that account has not verified the address |
| `expected-account` | A request to `/api/v1` with the header `Reslope-Account: <account id>` is served for that account or refused |
| `preview-address` | `GET /api/v1/artifacts/<slug>/preview-address` gives an address that shows one version without cookies, for a web view in an app |
| `sharing-confirmation` | `GET /api/v1/artifacts/<slug>/sharing` names the `revision` of the main link, and `PUT` with `expectedRevision` is refused if it is out of date |
| `token-notifications` | `GET` and `POST /api/v1/notifications` also accept a token of the person |
| `token-scopes` | `scopes` in `POST /api/v1/device/start` asks for a personal token with extra powers: `sign-ins`, `workspaces` or `admin` |
| `token-sign-out` | `DELETE /api/v1/me/tokens/current` ends the personal token that the request carries |
| `upload-cancel` | `DELETE /api/v1/uploads/<versionId>` gives up an open upload |
| `upload-list` | `GET /api/v1/uploads` lists your open uploads. The list and each upload show the target and progress. `GET /api/v1/operations/<key>` identifies the upload holding the key |
| `workspace-admin-sharing` | The addresses of `admin-sharing` also serve an administrator of a workspace, for the artifacts in it, with a personal token that has the scope `artifacts`. The download does not |

**If you write a client:**

- Ask for a feature by its name. Never compare releases: `release` is for people, for example to say which server needs an update.
- Ignore names you don't know, and treat a missing name as something the server can't do.
- A name says what the release can do, not how the server is set up. Whether people can sign in is in `signInEnabled`.
- Servers up to 0.3.2 have neither field. To tell them apart, send `GET /api/v1/auth/app-session` without credentials. A 405 means 0.3.1 or 0.3.2, which have `app-session` and `comments-overview`. A 404 means 0.3.0, which has neither. None of the three has any other name in the table.
- Check for `app-session` before you open a browser to sign in, and on a phone for `app-sign-in-phone` too. A 0.3.0 server shows “Unknown application” there and never returns to the app.

**If you change the server:**

- A new address that an app calls needs a new name in [`features.ts`](../packages/contracts/src/features.ts) and in the table above. So does a new ability of an existing address, if an app has to know about it first.
- A new address also needs a line in `cli/test/abilities.txt`, which says [how the command line covers it](CLI-COVERAGE.md).
- Within `v1`, never remove a name or give it a new meaning. If the behavior changes, add another name.

**Before 0.3** the addresses were `/api/sites/…`, `/api/me/sites` and `/api/…` without a version. They work until 0.4 and answer with a `Link` header that names the new address. To move, use `/api/v1/artifacts/…`, `/api/v1/me/artifacts` and `/api/v1/…`. The field names in requests and answers are the same.

### Say which account a request is for

An app that shows several accounts can lose a session at any moment. Without this header the server then treats the request like one from a visitor, or like one from whoever is signed in now. Something could be published for nobody or for the wrong person.

Send `Reslope-Account: <account id>` with every request to `/api/v1`. The id is `user.id` from `GET /api/v1/auth/me`. It works with a session cookie and with a token.

| Answer | What it means |
| --- | --- |
| `401` with `code: "session_ended"` | The request is not signed in as this account. Sign in again and repeat it. A write was refused before it began. A read may have counted as a view. |
| `400` with `code: "two_credentials"` | The request carries an `Authorization` header and a session cookie, which can belong to different people. Send one of them. |
| `400` with `code: "account_not_used"` | A code or ticket decides whose account this address works for, not the sign-in. Leave the header out. |
| Any answer that repeats the header with the same id | The server checked the account before it began. |
| Any other answer without the header | The server did not check, or the session ended while it worked. It may also be older than this feature. |

- No request with the header is served as a visitor or as somebody else. If the session ends while the server works, the request finishes as the person who began it or fails.
- When a write fails in any other way, its outcome is unknown, like after a lost answer. Look at what is there before you repeat it.
- Leave the header out of `GET /api/v1/auth/me` when you ask who is signed in, and out of `POST /api/v1/auth/app-session`, which opens the session. `POST /api/v1/device/start`, `POST /api/v1/device/poll` and `PUT /api/v1/uploads/<id>/handoff` refuse it with `account_not_used`.
- Leave it out of every request that you send without a credential, for example `GET /api/v1/instance` or `GET /api/v1/explore`. With the header, such a request gets `401`.
- The header gives no access. It can only make the server refuse.
- Send it to `/api/v1` only. Other addresses never repeat it. Servers up to 0.3.3 ignore it, so check for the feature `expected-account`.
- Without the header nothing changes.

## Public addresses

### Server and sign-in

| Address | What it does |
| --- | --- |
| `GET /api/v1/instance` | Name, sign-in options, release, features and the API versions this server speaks |
| `GET /api/v1/auth/me` | Who you are, which personal token you sent, and the limits for uploads and data |
| `POST /api/v1/auth/app-session` | [Open a web session in an app's own window](APP-SIGN-IN.md) |
| `POST /api/v1/device/start` | Start a sign-in that a person approves in the browser |
| `POST /api/v1/device/poll` | Collect the token once it is approved |
| `GET /api/v1/me/tokens` | [List your personal tokens](#list-personal-tokens) |
| `POST /api/v1/me/tokens` | [Create a personal token](#create-a-personal-token) in the browser |
| `DELETE /api/v1/me/tokens/<id>` | [Revoke a personal token](#revoke-a-personal-token) |
| `DELETE /api/v1/me/tokens/current` | End the personal token that the request carries. An app ends its own at `/oauth/revoke`, a browser signs out |
| `GET /api/v1/me/connections` | [List your connected apps](#list-connected-apps) |
| `DELETE /api/v1/me/connections/<id>` | [Disconnect an app](#disconnect-an-app) |

`POST /api/v1/device/start` takes two optional fields. `name` is what your program calls itself: one line, at most 60 characters. It becomes the name of the token. `scopes` asks for more than an ordinary token has: `sign-ins`, `workspaces`, `admin` or `artifacts`. A server without the feature `admin-download` does not know `artifacts` and refuses the request.

- **What each one opens** is listed [below](#give-a-token-extra-powers). Everything else works as with an ordinary token.
- The person sees the name, each power and the end date, and allows all of it or nothing. They need the role themselves: `workspaces` takes an administrator of a workspace, `admin` one of the server, and `artifacts` either of them. A server without the feature `workspace-admin-sharing` wants an administrator of the server for `artifacts` too.
- The token ends 30 days after the approval. From then on every request with it gets `401` with the code `token_expired`, or `session_ended` if it also names an account. A token without scopes does not end.
- The answer of `POST /api/v1/device/poll`, `GET /api/v1/auth/me` (under `token`) and the list of tokens show `scopes` and `expiresAt`, in milliseconds.

### Artifacts

| Address | What it does |
| --- | --- |
| `GET, POST /api/v1/artifacts` | The public directory; create an artifact |
| `GET, PATCH, DELETE /api/v1/artifacts/<slug>` | Read, rename or delete one |
| `POST /api/v1/publications` | Create or replace, with title, tags, preview and access in one call |
| `POST /api/v1/artifacts/<slug>/edit` | Change one file |
| `GET, POST /api/v1/artifacts/<slug>/versions` | History; replace the content |
| `POST /api/v1/artifacts/<slug>/rollback` | Bring back an earlier version |
| `GET, POST, PATCH /api/v1/artifacts/<slug>/fork` | Whether it may be copied; copy it; allow copying |
| `GET /api/v1/artifacts/<slug>/download` | The original file |
| `GET /api/v1/artifacts/<slug>/export` | One version as a ZIP |
| `GET /api/v1/artifacts/<slug>/text` | The text of a version |
| `GET /api/v1/artifacts/<slug>/grep` | Find literal text in its files |
| `GET, PUT, DELETE /api/v1/artifacts/<slug>/official` | The [official version](OFFICIAL-VERSIONS.md) |
| `PUT /api/v1/artifacts/<slug>/lifecycle` | Active, retired or superseded |
| `GET, PUT /api/v1/artifacts/<slug>/tags` | Its tags |
| `GET, PUT /api/v1/artifacts/<slug>/description` | Its description |
| `GET, PUT, DELETE /api/v1/artifacts/<slug>/preview` | Its picture in lists |
| `GET /api/v1/artifacts/<slug>/preview-address` | [Show a version in an app](#show-a-version-in-an-app) |
| `POST /api/v1/artifacts/<slug>/ownership` | Give it to another owner |
| `GET /api/v1/operations/<key>` | The result of a write sent with `Idempotency-Key` |

### Find and organise

| Address | What it does |
| --- | --- |
| `GET /api/v1/search` | Search titles, text and tags |
| `GET /api/v1/tags` | Tags in use |
| `GET /api/v1/feed` | [Your library](#show-a-persons-library), page by page: your artifacts and those shared with you, with folders and pins |
| `GET /api/v1/me/artifacts` | Your artifacts |
| `GET, POST /api/v1/me/adopt` | Artifacts published from this browser before you signed in |
| `GET, POST /api/v1/me/folders` | Your folders |
| `PATCH /api/v1/me/folders/<id>` | [Rename a folder](#rename-a-folder) |
| `DELETE /api/v1/me/folders/<id>` | [Delete a folder](#delete-a-folder) and keep its artifacts |
| `POST /api/v1/me/folders/import` | [Import folders](#import-folders) and file artifacts by slug |
| `PUT /api/v1/me/folders/assignments` | Move an artifact to a folder |
| `GET, POST /api/v1/me/pins` | The names of what you pinned, as `slugs`; pin several, sent as `slugs` |
| `PUT, DELETE /api/v1/me/pins/<slug>` | Pin or unpin one |

### Uploads

| Address | What it does |
| --- | --- |
| `POST /api/v1/uploads` | Open an upload |
| `GET /api/v1/uploads` | Up to 50 of your open uploads, newest first |
| `GET, DELETE /api/v1/uploads/<versionId>` | Its progress; give it up. `cancelled` is `false` if you have no open upload with this id, and a package that is being processed answers `409` |
| `PUT /api/v1/uploads/<versionId>/files/<relpath>` | Send a whole file |
| `PUT /api/v1/uploads/<versionId>/chunks` | Send part of an archive |
| `POST /api/v1/uploads/<versionId>/commit` | Publish it |
| `POST /api/v1/uploads/<versionId>/retry` | Try a failed archive again |
| `POST, PUT /api/v1/uploads/<versionId>/handoff` | Get a one-time ticket; send an archive with it |

`GET /api/v1/uploads` returns `{ uploads: [...] }` for the current account or anonymous browser. Expired uploads and submitted jobs are excluded. See `GET /api/v1/uploads/jobs` for submitted folders and archives. An app needs the same read permission for both lists.

Each entry and the response for one open upload give `versionId`, `source` (`folder`, `archive` or `null` for single files), the archive `name`, `title` and `targetSlug` (`null` when absent), `receivedFiles`, `receivedBytes`, `createdAt` and `expiresAt` (Unix milliseconds). Bytes include unfinished chunks. A file counts once its last chunk arrives.

While a job holds a publication key, `GET /api/v1/operations/<key>` returns `status: "running"` and an `upload` object with `versionId`, `status` and `retryable`. A failed job keeps the key until you cancel it or it expires. Cancelling frees the key for a replacement upload. A completed publication keeps its saved result.

### Sharing

| Address | What it does |
| --- | --- |
| `GET, PUT /api/v1/artifacts/<slug>/sharing` | Who can open the main link |
| `GET, POST /api/v1/artifacts/<slug>/shares` | Separate share links |
| `PATCH, DELETE /api/v1/artifacts/<slug>/shares/<shareId>` | Change or revoke one |

### [Comments](COMMENTS.md)

| Address | What it does |
| --- | --- |
| `GET, POST /api/v1/artifacts/<slug>/comments` | Threads; start one |
| `GET /api/v1/artifacts/<slug>/comments/<threadId>` | One thread |
| `GET, POST /api/v1/artifacts/<slug>/comments/<threadId>/messages` | Its messages; reply |
| `PATCH, DELETE /api/v1/artifacts/<slug>/comments/<threadId>/messages/<messageId>` | Edit or delete one |
| `PUT /api/v1/artifacts/<slug>/comments/<threadId>/messages/<messageId>/reactions` | React |
| `PATCH /api/v1/artifacts/<slug>/comments/<threadId>/status` | Resolve or reopen |
| `GET, PATCH /api/v1/artifacts/<slug>/comments/<threadId>/result` | The version that answers it |
| `GET, POST /api/v1/artifacts/<slug>/comments/<threadId>/subscription` | Follow or unfollow |
| `GET /api/v1/artifacts/<slug>/comments/<threadId>/agent-context` | The thread with its evidence, for an agent |
| `GET /api/v1/artifacts/<slug>/comments/agent-list` | Short summaries, for an agent |
| `GET /api/v1/artifacts/<slug>/comments/aggregate` | All discussions a manager may see |
| `GET, POST /api/v1/artifacts/<slug>/comments/unread` | Unread messages; mark them read |
| `GET /api/v1/artifacts/<slug>/comments/permissions` | What you may do |
| `GET /api/v1/artifacts/<slug>/comments/overview` | Totals of the open threads, and where the 300 most recently updated ones are. Needs `versionId` |
| `GET /api/v1/artifacts/<slug>/comments/options` | Filter choices |
| `GET /api/v1/artifacts/<slug>/comments/mentions` | People you can mention |
| `GET, POST /api/v1/notifications` | Your [notifications](COMMENTS.md#notifications), `unread=1` for the unread ones, `badge=1` for whether there are any; mark one (`id`) or all up to a time (`through`) as read |
| `POST /api/v1/artifacts/<slug>/comments/attachments` | Add an image |
| `GET, DELETE /api/v1/artifacts/<slug>/comments/attachments/<id>` | Read or delete one |

### [Data](ARTIFACT-DATA.md) and [connectors](LIVE-ARTIFACTS.md)

| Address | What it does |
| --- | --- |
| `GET /api/v1/artifacts/<slug>/data` | Collections, counts, limits and rules |
| `POST /api/v1/artifacts/<slug>/data/read` | Read or query |
| `POST /api/v1/artifacts/<slug>/data/write` | Write |
| `GET /api/v1/artifacts/<slug>/data/freshness` | When it last changed |
| `GET /api/v1/artifacts/<slug>/data/export` | SQLite or JSON |
| `GET /api/v1/artifacts/<slug>/data/snapshots` | Earlier states |
| `POST /api/v1/artifacts/<slug>/data/restore` | Bring one back |
| `GET /api/v1/artifacts/<slug>/connectors` | Declaration and state |
| `POST /api/v1/artifacts/<slug>/connectors/<name>/run` | Run now |
| `POST /api/v1/artifacts/<slug>/connectors/<name>/approve` | Approve |
| `PUT, DELETE /api/v1/artifacts/<slug>/connectors/<name>/secret` | Store or remove its key |
| `POST /api/v1/artifacts/<slug>/connectors/<name>/google` | Connect Google Docs |
| `POST /api/v1/artifacts/<slug>/connectors/<name>/linear` | Connect Linear |

### [Workspaces and roles](RBAC.md)

| Address | What it does |
| --- | --- |
| `GET, POST /api/v1/tenants` | Your workspaces; create one |
| `GET, PATCH /api/v1/tenants/<tenantId>` | One workspace |
| `GET, PUT /api/v1/tenants/<tenantId>/members` | Its members |
| `GET, PUT /api/v1/tenants/<tenantId>/viewer-access` | Whether viewers may edit by default |
| `GET, POST /api/v1/authorization/bindings` | Roles given on a resource |
| `PATCH, DELETE /api/v1/authorization/bindings/<id>` | Change or remove one |
| `GET /api/v1/authorization/effective` | What you can do, and why |
| `GET /api/v1/authorization/resources` | What you can manage |
| `GET /api/v1/authorization/roles` | Roles you can give |
| `GET /api/v1/authorization/subjects` | Who can get a role |

### [Running a server](../SELFHOST.md)

| Address | What it does |
| --- | --- |
| `GET /api/v1/admin/artifacts` | Every artifact on the server |
| `POST /api/v1/admin/artifacts/<slug>/owner` | Give one to another owner |
| `POST /api/v1/admin/reconcile` | Clean up files no version uses |
| `GET /api/v1/admin/overview` | [The state of the server](#administer-a-server) |
| `GET /api/v1/admin/log` | What administrators did |
| `GET /api/v1/admin/users` | Find accounts |
| `PATCH /api/v1/admin/users/<id>` | Disable or enable an account |
| `PATCH /api/v1/admin/users/<id>/tenant` | Set somebody's default workspace |
| `PATCH, DELETE /api/v1/admin/artifacts/<slug>` | Take any artifact down, bring it back or delete it |
| `GET /api/v1/admin/artifacts/<slug>/download` | Download any artifact, with a reason |
| `GET, PUT /api/v1/admin/artifacts/<slug>/sharing` | See and change who can open any artifact, with a reason |
| `GET, POST /api/v1/admin/artifacts/<slug>/shares` | Its separate share links |
| `PATCH, DELETE /api/v1/admin/artifacts/<slug>/shares/<shareId>` | Change or revoke one |
| `GET, POST /api/v1/admin/artifacts/<slug>/bindings` | Roles given on it |
| `PATCH, DELETE /api/v1/admin/artifacts/<slug>/bindings/<id>` | Change or remove one |

## Give a token extra powers

A personal token publishes and works with your artifacts. For more, ask for a scope when you [start the sign-in](#server-and-sign-in). The scope opens the addresses below, and your role is checked on every request: a token never does more than you could do in the browser.

| Scope | Opens | Role |
| --- | --- | --- |
| `sign-ins` | `GET /me/tokens`, `DELETE /me/tokens/<id>`, `GET /me/connections`, `DELETE /me/connections/<id>`, `DELETE /artifacts/<slug>/connectors/<name>/secret` | It is about your own account. For the key of a connector: you own the artifact |
| `workspaces` | `GET, PATCH /tenants/<tenantId>`, `GET, PUT` of its `members`, `sharing-defaults` and `viewer-access`; everything under `/authorization/` except `effective`, for a resource of the type `tenant` | Administrator of that workspace |
| `admin` | Everything under `/admin/` except the download and the sharing of an artifact, `POST /tenants`, enabling and disabling a workspace, and what `workspaces` opens, for every workspace. `GET /tenants` lists all of them, and `isAdmin` in `GET /auth/me` can be `true` | [Administrator of the server](#administer-a-server) |
| `artifacts` | Under `/admin/artifacts/<slug>/`: `download`, `sharing`, `main-sharing`, `shares` and `bindings`, with a reason each time. Nothing else. An administrator of the server also needs `admin` to find artifacts | Administrator of the server. For everything but `download` also of the workspace that the artifact is in |

All addresses start with `/api/v1`.

- **Without the scope** you get `403` with `{"code": "insufficient_scope", "scope": "workspaces"}`. The scope is the word to ask for.
- **With the scope but without the role** you get `403` with the code `role_required`. A new token does not help.
- **For a role you may not know about** you get `404`, as for an ID that does not exist: `/authorization/bindings/<id>` for a role on a workspace you do not administer, and everything under `/authorization/` about an artifact you cannot open.
- **Never, with any scope:** create a token, approve a device or an app, store or approve a connector's key, connect Google Docs or Linear, or open or change other people's artifacts and comments with `X-Management-Reason` or as an administrator. The one exception is what `artifacts` opens. The addresses under `/api/v1/artifacts/` stay closed, also with that scope. The tools of an agent and the tokens of apps gain nothing either.
- **The log names the token.** The server's log and the record of a workspace have `token` with its `id` and `name`, next to the person. It is `null` for a browser and in older entries.

## Administer a server

These are the details of the last twelve rows above. The OpenAPI file has the type of every field.

**Who may call them:** the operator token (`RESLOPE_PUBLISH_API_TOKEN`) as a bearer token, and the web session of an active account whose verified address is in `RESLOPE_ADMIN_EMAILS`. A change with a web session also needs the `Origin` header of the server. An administrator can also use a personal token with the [scope `admin`](#give-a-token-extra-powers), and to download or share any artifact with `artifacts`. Other personal tokens and tokens of apps are refused, also those of an administrator.

**Names:** a site is an artifact, and a tenant is a workspace. Times are milliseconds since 1970, sizes are bytes. Limits on the length of a text count an emoji as two characters or more.

**State of the server.** `GET /api/v1/admin/overview` takes no parameters and answers with:

- `overview`: the numbers `users`, `disabledUsers`, `sites`, `anonymousSites` (without an owner), `takenDownSites`, `deletedSites` (their files are not yet removed for good) and `byteTotal`. `sites` includes those without an owner and those taken down, but not the deleted ones.
- `runtime`: the lists `errors`, `warnings` and `lines` about the setup. They are sentences for people, and the wording can change.
- `recent`: the 20 newest log entries.

**Log.** `GET /api/v1/admin/log` answers with `entries`, newest first. There are no pages. Its parameters are `limit` (1 to 500, 100 if you leave it out) and `target` (up to 100 characters), which must be the whole `targetId`. An entry has:

- `id`, `createdAt` and `action`, for example `user.disable`. New actions can appear.
- `actorKind`: `user`, `token` (the operator token) or `system` (the server itself), and `actorUserId`, which is `null` unless it is a `user`.
- `token`: `id` and `name` of the personal token the person used, or `null`.
- `targetKind`: `user`, `site` or `system`, and `targetId`. New kinds can appear.
- `reason` and `ip`, or `null`. The reason is text for people, so don't take it apart.

A changed default workspace is the action `user.default_tenant.change`, and its reason names the old and the new workspace. Servers up to 0.3.3 record it only with the workspace.

**Accounts.** `GET /api/v1/admin/users` answers with `users` and `total`, the number of all that match. Behind the last page `total` is 0. Its parameters:

- `q`: part of the email address or name, up to 200 characters
- `sort`: `recent` (last sign-in, the default), `storage` or `sites`, highest first
- `disabled`: `1` for disabled accounts only
- `limit`: 1 to 200, 50 if you leave it out
- `offset`: how many to skip. Somebody who signs in meanwhile can move to another page

An account has `id`, `email`, `emailVerified`, `displayName`, `isAdmin` (the verified address is in `RESLOPE_ADMIN_EMAILS`, also if the account is disabled), `tenantId` (the default workspace), `memberships` (`id` and `name` of each workspace), `siteCount`, `byteTotal`, `lastLoginAt`, `disabledAt` and `disabledReason`.

**Disable or enable.** `PATCH /api/v1/admin/users/<id>` takes `{"disabled": true, "reason": "Left the company"}`. The reason has up to 500 characters. It is required to disable, and the person sees it when they try to sign in. Disabling ends their sessions, tokens and connected apps for good. The answer is `user` with `id`, `disabledAt` and `disabledReason`.

**Default workspace.** `PATCH /api/v1/admin/users/<id>/tenant` takes `{"tenantId": "<workspace id>"}` and no other field. The account joins the workspace if it is not a member. The answer has `tenantId` and `membershipAdded`. Repeating it changes nothing.

**Any artifact.** If the answer is a success, the change is in the log with its reason. The artifact's owner can see both, but not who did it. A reason has up to 500 characters.

- **Take down:** `PATCH /api/v1/admin/artifacts/<slug>` with `{"takenDown": true, "reason": "Contains personal data"}`. The reason is required.
- **Bring back:** with `{"takenDown": false}` it opens again, and with `{"deleted": false}` a deleted artifact comes back, until the server starts to remove its files for good. A `reason` is optional. Send either `takenDown` or `deleted`.
- **Delete:** `DELETE /api/v1/admin/artifacts/<slug>` with `{"reason": "Spam"}`. The reason is required.

These three answer with `site`, which has `id`, `slug`, `updatedAt`, `takenDownAt`, `takenDownReason` and `deletedAt`.

**Act on any artifact, with a reason.** This is for the addresses in the next two parts.

- **Reason:** required in the header `X-Management-Reason`, up to 500 characters. With `X-Management-Reason-Encoding: percent` the server decodes it, which you need for anything but plain ASCII. Without a usable reason you get `400` with the code `reason_required`.
- **Log:** `site.download`, `site.access_view` or `site.access_change`, with the person, their token and the reason. It is saved before the server does anything else. If that fails, so does the request. The entry says what was asked for, so it is also there if the server then refuses the change. The artifact's owner sees the action and the reason, but not who it was.
- **Who:** as above, but a personal token needs the scope `artifacts`. The scope `admin` alone is refused. With that scope an administrator of a workspace may also see and change who can open the artifacts in it, but not download them.
- **Not found:** `404` if the artifact does not exist or is deleted, or if its workspace is disabled. An administrator of a workspace gets the same answer for an artifact in another one.

**Download any artifact.** `GET /api/v1/admin/artifacts/<slug>/download` sends the current version as it was uploaded, or as a ZIP of its files. With `version` it sends another version. It also works for an artifact that is private or taken down.

Shared data and comments are not included.

**See and change who can open any artifact.** These addresses under `/api/v1/admin/artifacts/<slug>/` take and answer the same as those of the owner under `/api/v1/artifacts/<slug>/`:

- `GET, PUT sharing`: the access level, and with `?panel=1` the people and roles
- `GET, PUT main-sharing`: the main link with its passcode. `GET` also has `artifact` with the `title`, `tenantId`, `ownerId` and `takenDownAt`
- `GET, POST shares`; `PATCH, DELETE shares/<shareId>`; `POST, DELETE shares/<shareId>/grants`: separate links and who is invited to them
- `GET, POST bindings`; `PATCH, DELETE bindings/<id>`: roles. They work like `/api/v1/authorization/bindings`, but without `resource`, because the address names the artifact

While an artifact is taken down, only the operator token can change who can open it.

| Answer | Meaning |
| --- | --- |
| `400` | A parameter or field is missing or outside its limits. For an account: it does not exist, is already in that state, or cannot be disabled, because it is your own, administers the server or is the only active administrator of an enabled workspace. For a workspace: it is unknown, disabled or `anonymous`, or the account is a guest and it is not `init`. For an artifact: it does not exist, is already in that state, is deleted when you take it down or end that, or the server has started to remove its files |
| `401` | You don't administer this server, or a change with a web session came without the right `Origin`. The answer does not say whether a token has ended or belongs to nobody. `GET /api/v1/auth/me` does |
| `403` with `code: "insufficient_scope"` | A personal token without the scope `admin`, for `download` and the sharing of an artifact `artifacts`, or a token of an app that lacks the scope for reading or writing. With that scope an app's token gets a `401` |
| `403` with `code: "role_required"` | A personal token with the scope, but its person does not administer this server. For the sharing of an artifact: nor any workspace |
| `429` | Too many requests. Not for the default workspace |

Every error has `error`, a sentence for people.

**Not part of the contract:** answers have more fields than these, which the web app uses and which can change in any release. They are `limit`, `offset` and `quota` in the list of accounts, `authProvider`, `avatarUrl`, `createdAt` and `updatedAt` of an account, and everything but the named fields in the answers to a change of an account or artifact.

## Show a version in an app

A web view in an app has no session cookie. `GET /api/v1/artifacts/<slug>/preview-address` gives it an address that works without one, for one version and its files. Send the person's [web session](APP-SIGN-IN.md) as the cookie. `v` picks a version; without it you get the one the person would see.

```json
{
  "url": "https://your-server/api/preview/q3~v3.…/",
  "versionId": "ver_…",
  "binding": "5f0c1c1e-…",
  "expiresAt": 1798144200000
}
```

Check that `url` is on the server you asked, as `previewAddress` in `packages/client` does, and load it in the web view. The page stays in the same [sandbox](../SECURITY.md#uploaded-pages) as in the web app.

**The address is a secret, like a link.** Anyone who has it can open that version until it ends. Keep it out of logs, crash reports, analytics and share sheets. To share an artifact, use its normal link.

**Renew it before `expiresAt`** (milliseconds since 1970). Ask again with `v=<versionId>&binding=<binding>` and put the new address into the page's `<base>`. The page stays where it is, and files it loads from then on use the new address:

```js
const base = document.querySelector("base");
base.href = base.href.replace(oldUrl, newUrl);
```

Files that a script or stylesheet loads relative to its own address still use the old one. If they fail after the old address ends, load the new `url`.

**When it ends.** After 30 minutes, or when the session ends as far as the server knows now, if that is sooner. `expiresAt` says which. Access can end sooner, for example when a share link or the app's connection runs out. If the address answers 404, ask for a new one: that answer says whether the person may still open it. The server also checks each request, so the address stops at once when:

- the person signs out, or the app opens a new session for the same connection;
- the person loses access, or the artifact is deleted or taken down;
- a newer version is published and the person may not open older ones.

A version that is public and current opens for everyone, so its address does not depend on a session. You get one without signing in, and it survives a sign-out. It ends when a newer version is published, unless the old one stays open to everyone as the official version. This is also so for the owner, who can then ask for a new address for the old version.

| Answer | Meaning |
| --- | --- |
| `400` `invalid_binding` | Send `binding` exactly as you got it, or leave it out |
| `403` `session_required` | The request has an `Authorization: Bearer` header. A token is refused, because the address would end when the token is renewed |
| `404` | No such artifact or version, no access, or nobody is signed in. The answer does not say which. A taken-down artifact answers this too, except to its owner and moderators |

## Show a person's library

`GET /api/v1/feed` gives one page of the person's own artifacts and those shared with them, the most recently changed first. Servers from 0.3.0 on answer as described here.

- **Pages:** `page` starts at 0, and `pageSize` is 12, 24 or 48. There is a next page if `(page + 1) * pageSize < total`. After the last page you get the last one again, and `query.page` says which one it is.
- **Folders:** `folder` is an id from `GET /api/v1/me/folders`, or `unfiled`. If the folder is gone, you get the whole library and `query.folder` is `all`.
- **What to include:** `scope` is `feed` (both), `owned`, `collab` (shared with the person) or `pinned`. `kind` takes one kind, and `sort=title` sorts by title.
- **Search:** `q` searches titles. Artifacts with an official version come first then, and retired and superseded ones last.
- **Left out of `feed`:** drafts of other people, and their retired and superseded artifacts unless you search. `include_drafts=1` and `include_retired=1` bring them in.
- **Cards:** only `controls=cards` adds `cards`, with one entry for each slug in `sites`. An artifact that is only in `pinnedSites` has none.

You can rely on the fields in this table. The answer has more of them for the web app, and those can change in any release. All times are in milliseconds.

| Field | Type | What it says |
| --- | --- | --- |
| `total` | integer | How many artifacts there are on all pages |
| `query.page` | integer | The page you got |
| `query.folder` | string | The folder you got |
| `viewer.userId` | string | Whose library this is |
| `viewer.displayName` | string or null | Their name |
| `viewer.guest` | boolean | Whether they are a guest here |
| `sites[]` | object | The artifacts of this page |
| `pinnedSites[]` | object | What the person pinned last, at most 12. It has the same fields and comes with every page of these scopes |
| `sites[].slug` | string | The artifact's name in addresses |
| `sites[].title` | string | Its title |
| `sites[].kind` | "single" or "folder" or "document" | A page, several files, or a document such as a PDF |
| `sites[].relationship` | "owned" or "shared" or "public" | Whether it is the person's own, shared with them, or only open to everybody, which happens among pins |
| `sites[].authorName` | string or null | Whose it is. Null: they have no name that this person may see |
| `sites[].updatedAt` | integer | When it changed |
| `sites[].pinned` | boolean | Whether the person pinned it |
| `sites[].thumbnailVersion` | string or missing | Which picture it has. Missing: no picture |
| `sites[].status` | object | Which version to open |
| `sites[].status.draft` | boolean | Whether the owner calls it a draft |
| `sites[].status.lifecycle.state` | "active" or "retired" or "superseded" | Whether it is still in use |
| `sites[].status.official` | object or null | The [official version](OFFICIAL-VERSIONS.md), if there is one |
| `sites[].status.recommended` | object or null | What to open. Null if there is nothing to recommend, as for most drafts and retired artifacts: then open the artifact without naming a version |
| `sites[].status.recommended.basis` | "official" or "latest" or "replacement" | Why this one |
| `sites[].status.recommended.slug` | string | The artifact to open. With `replacement` it is another one |
| `sites[].status.recommended.versionId` | string | The version to open |
| `cards.<slug>.takenDownAt` | integer or null | When a moderator took it down. Don't show its picture then |
| `cards.<slug>.officialVersionId` | string or null | The version the owner made official. Go by `status.official`, which is null if the person cannot open it |

Treat a value you don't know like a missing one: a later release can add another `kind`, for example.

- **Picture:** `GET /api/thumbnails/<slug>?v=<thumbnailVersion>` answers with a WebP, PNG or JPEG, or with 404. The server only has the newest picture and sends it for every `v`. The header `X-Thumbnail-Version` says which one it is. If `Cache-Control` has `no-store`, the picture shows shared data: don't save it.
- **Folders:** `GET /api/v1/me/folders` gives `folders`, a list with `id` and `name`, and `assign`, which has the folder id for each slug that is in a folder. A person can file every artifact they can open. It gives nobody access.
- **Pins:** `PUT` and `DELETE /api/v1/me/pins/<slug>` answer with `pinned`. Repeating one is fine. `PUT` answers 404 if the person cannot open the artifact.

## Manage folders and sign-ins

These addresses work on your own account. You can use a browser session for all of them. For changes, the browser must send an `Origin` header that matches the server.

- **Folders** also accept an ordinary personal token or an app token with `artifacts:write`.
- To **list or revoke tokens and app connections**, you can also use a personal token with [`sign-ins`](#give-a-token-extra-powers). Only a browser session can create a token here. An app token cannot manage sign-ins.

Success gives 200 unless stated otherwise. Times are milliseconds since the Unix epoch. See [errors](#errors-for-folders-and-sign-ins) below.

### Rename a folder

Send `PATCH /api/v1/me/folders/<id>` with `{"name":"Trip maps"}`. The server trims the name, reduces runs of whitespace to one space and keeps up to 40 UTF-16 code units. Repeating the change succeeds. A missing, blank or non-string name gives 400. A folder you don't have gives 404.

| Field | Type | What it says |
| --- | --- | --- |
| `ok` | boolean | True when the server saved the name |

### Delete a folder

`DELETE /api/v1/me/folders/<id>` leaves its artifacts unfiled. A missing folder gives 404, including on a second delete. If sharing is on for the folder, you get 409. Review its sharing first.

| Field | Type | What it says |
| --- | --- | --- |
| `deleted` | boolean | True when the server deleted the folder |
| `id` | string | Which folder it deleted |

### Import folders

To file `paris` in Maps, send `POST /api/v1/me/folders/import` with `{"folders":[{"id":"a","name":"Maps"}],"assign":{"paris":"a"}}`. The ids in the file connect slugs to folders. The server chooses its own ids and creation times.

- The server takes the first 50 distinct, nonblank string ids. A missing or blank name becomes `Untitled folder`. Invalid JSON or no `folders` array counts as an empty import.
- Names match without regard to case. The server creates new folders until you have 50. A repeat matches the ones it made.
- The server tries the first 500 assignments with a nonempty slug and an id from those folders. It skips artifacts you cannot open, ones already filed and destinations that are shared or could not be created. Each change is saved separately. You can repeat an interrupted import.

The answer includes all your folders and assignments. The counts cover just this request.

| Field | Type | What it says |
| --- | --- | --- |
| `folders[]` | object | One of your folders |
| `folders[].id` | string | Its id on this server |
| `folders[].name` | string | Its name |
| `folders[].createdAt` | integer | When the server created it |
| `assign` | object | Where each filed artifact belongs |
| `assign.<slug>` | string | The folder id for this artifact |
| `report` | object | What this import did |
| `report.foldersCreated` | integer | How many folders it added |
| `report.foldersMatched` | integer | How many names it reused, including repeats in the file |
| `report.sitesFiled` | integer | How many artifacts it filed |
| `report.sitesSkipped` | integer | Assignments it tried but did not save |

### List personal tokens

`GET /api/v1/me/tokens` gives your current tokens, newest first. Repeat it to refresh the list. It never shows the secrets.

| Field | Type | What it says |
| --- | --- | --- |
| `tokens[]` | object | One active personal token |
| `tokens[].id` | string | The id to revoke |
| `tokens[].name` | string | The name given at sign-in or creation |
| `tokens[].createdAt` | integer | When the server issued it |
| `tokens[].lastUsedAt` | integer or null | Its last recorded use, or null before the first use |
| `tokens[].scopes[]` | string | One extra power. The list is empty for an ordinary token |
| `tokens[].expiresAt` | integer or null | When it expires, or null for no expiry |

### Create a personal token

Send `POST /api/v1/me/tokens` with `{"name":"Laptop"}` from a browser session. Each success gives 201 and a new ordinary token, even for the same name. Save the secret now. You cannot read it again.

Use a string of 1 to 80 characters after trimming. You get 400 for invalid JSON, an invalid name or a missing name. You also get 400 if you already have 100 active tokens. A body over 4096 bytes gives 413.

| Field | Type | What it says |
| --- | --- | --- |
| `id` | string | The id to revoke |
| `token` | string | The secret to send as a bearer token |

### Revoke a personal token

`DELETE /api/v1/me/tokens/<id>` ends the token with that id. An unknown or already revoked id gives 404. If you revoke the token you sent, using it again gives 401.

| Field | Type | What it says |
| --- | --- | --- |
| `ok` | boolean | True when the server revoked the token |

### List connected apps

`GET /api/v1/me/connections` gives the connections that can still refresh their access, newest first. Repeat it to refresh the list.

| Field | Type | What it says |
| --- | --- | --- |
| `connections[]` | object | One grant of access to an app |
| `connections[].id` | string | The grant id to disconnect |
| `connections[].clientId` | string | The app's OAuth client id |
| `connections[].clientName` | string | The name of the app |
| `connections[].clientHost` | string or null | The hostname if the client id is an HTTPS URL, otherwise null |
| `connections[].scope` | string | Granted scopes separated by spaces |
| `connections[].connectedAt` | integer | When you connected the app |
| `connections[].lastUsedAt` | integer or null | The last recorded use of any token for this grant, or null if unused |

### Disconnect an app

`DELETE /api/v1/me/connections/<id>` revokes the access and refresh tokens for that grant. An unknown or already disconnected grant gives 404.

| Field | Type | What it says |
| --- | --- | --- |
| `ok` | boolean | True when the server disconnected the app |
| `revoked` | integer | How many tokens it revoked |

### Errors for folders and sign-ins

You get 401 without a valid sign-in, with the wrong kind of credential or without the right browser origin for a change. A missing scope gives 403 with `insufficient_scope`. Folder changes and token creation can give 429 if you send too many requests. The [account header](#say-which-account-a-request-is-for) has its own checks.

| Field | Type | What it says |
| --- | --- | --- |
| `error` | string | What went wrong |
| `code` | string or missing | The reason, such as `insufficient_scope` or `token_expired` |
| `scope` | string or missing | The scope missing on a 403 |
| `limitBytes` | integer or missing | On 413, the server's inline upload limit. Token creation still has its own 4096-byte limit |
| `effect` | string or missing | On 413, `none` means nothing changed |
| `recovery` | string or missing | On 413, the general upload hint `upload_files`. For token creation send a smaller body |

## Addresses that never move

Other services, stored pages or browsers hold these, so they stay outside the version.

- `POST /api/auth/backchannel-logout`
- `GET /api/auth/callback`
- `GET /api/auth/login`
- `GET /api/connectors/google-docs/callback`
- `GET /api/connectors/linear/callback`
- `GET /api/preview/<slug>`
- `GET /api/preview/<slug>/`
- `GET /api/preview/<slug>/<asset>`
- `GET /api/slack/card/<slug>`
- `POST /api/slack/events`
- `GET, POST /api/thumbnail-render/<slug>`
- `GET /api/thumbnails/<slug>`
- `GET /v1/access/auth/oauth/callback`
- `/mcp`, `/oauth/…` and `/.well-known/…`

## Internal addresses

Only the web app uses these. They can change in any release. If you need one, [open an issue](https://github.com/puroman/reslope/issues) and we can make it public.

- `GET, PUT /api/v1/admin/artifacts/<slug>/main-sharing`
- `POST, DELETE /api/v1/admin/artifacts/<slug>/shares/<shareId>/grants`
- `POST /api/v1/admin/maintenance`
- `GET, POST /api/v1/admin/preview-key`
- `GET, PUT /api/v1/admin/settings`
- `GET, POST, DELETE /api/v1/admin/tag-groups`
- `GET /api/v1/admin/tenants/availability`
- `GET /api/v1/anonymous-feed`
- `GET /api/v1/artifacts/<slug>/admin-activity`
- `GET, PATCH /api/v1/artifacts/<slug>/comment-settings`
- `POST /api/v1/artifacts/<slug>/data/runtime`
- `POST /api/v1/artifacts/<slug>/data/runtime/publish`
- `GET /api/v1/artifacts/<slug>/events`
- `GET, PUT /api/v1/artifacts/<slug>/likes`
- `GET, PUT /api/v1/artifacts/<slug>/main-sharing`
- `POST /api/v1/artifacts/<slug>/main-sharing/unlock`
- `GET, POST /api/v1/artifacts/<slug>/permissions`
- `POST, DELETE /api/v1/artifacts/<slug>/shares/<shareId>/grants`
- `GET /api/v1/artifacts/<slug>/views`
- `POST /api/v1/auth/logout`
- `GET /api/v1/collections/<token>`
- `POST /api/v1/device/approve`
- `GET /api/v1/explore`
- `POST /api/v1/me/sharing/batch`
- `POST /api/v1/me/sharing/move`
- `GET, PUT /api/v1/me/sharing/preferences`
- `GET, POST /api/v1/me/sharing/scopes`
- `GET /api/v1/me/sharing/summary`
- `GET /api/v1/notifications/<id>`
- `GET /api/v1/oauth/authorize`
- `GET /api/v1/shares/<token>`
- `POST /api/v1/shares/<token>/unlock`
- `GET, PUT /api/v1/tenants/<tenantId>/sharing-defaults`
- `GET /api/v1/uploads/jobs`
- `GET /api/v1/users/search`

Retired, always answered with 410:

- `POST /api/v1/artifacts/<slug>/claim`
- `DELETE /api/v1/artifacts/<slug>/ownership`
