# HTTP API

Everything Reslope does is available over HTTP. The web app, the command line and MCP use the same addresses.

- **Sign in** with `Authorization: Bearer <token>`. Get a token with the device sign-in below or in **Settings → Apps and tokens**. Agents should read [`/for-agents.md`](../src/content/publish-skill.md) on their server, which has complete examples.
- **Subpath:** if the server runs under a path such as `/hub`, put it before every address.
- **Request and answer formats** are in the OpenAPI file. Generate it with `bun run generate:openapi`.

## Versions

The number in `/api/v1` is the API version. Every answer from the API has a `Reslope-Api-Version` header, and `GET /api/v1/instance` lists all versions the server speaks in `apiVersions`. A version the server doesn't speak gets a 404 with `code: "api_version_unsupported"` and the same list, so an app can ask for an update instead of failing later.

Within a version, public addresses stay, and answers can gain fields. Ignore fields you don't know.

### What a server can do

`GET /api/v1/instance` includes the public `displayName` and, only where they differ from Reslope's defaults, `color` (six-digit `#rrggbb`), `theme` (`neutral`, `warm` or `cool`) and `mark` (one filled SVG path in a 24 by 24 box). A build with its own `identity.json` sends all three. Clients validate each value independently and generate the colors locally. [Server settings](../SELFHOST.md#give-the-server-its-own-look) include an example.

`GET /api/v1/instance` also has the server's `release` and a list of `features`. A feature is something that 0.3.0 could not do and that an app needs to know about before it offers it:

| Name | What you can rely on |
| --- | --- |
| `admin-download` | `GET /api/v1/admin/artifacts/<slug>/download` gives an administrator any artifact for a recorded reason, also with a personal token that has the scope `artifacts` |
| `admin-sharing` | At `sharing`, `main-sharing`, `shares` and `bindings` under `/api/v1/admin/artifacts/<slug>/` an administrator sees and changes who can open any artifact, for a recorded reason. A personal token needs the scope `artifacts` |
| `admin-versions` | `GET /api/v1/admin/artifacts/<slug>/versions` lists the versions of any artifact for an administrator of the server, for a recorded reason. A personal token needs the scope `artifacts` |
| `app-session` | `POST /api/v1/auth/app-session` opens a web session for the built-in client `reslope-app`, which signs in through the browser and returns to `127.0.0.1` or `[::1]` |
| `app-sign-in-phone` | Sign-in for `reslope-app` may also return to exactly `dev.reslope.app:/signed-in` |
| `artifact-icons` | An artifact in `GET /api/v1/feed` whose `reslope.json` names an icon has `iconVersion`, and `GET /api/icons/<slug>?v=<iconVersion>` gives the picture as a PNG |
| `artifact-launch` | `GET /api/v1/artifacts/<slug>/launch` identifies a shortcut for the current account. Opening it checks access again |
| `collection-entries` | With `entries=collections`, `GET /api/v1/feed` pages personal collections, including empty ones, with up to three visible previews each |
| `comments-overview` | `GET /api/v1/artifacts/<slug>/comments/overview` gives the totals of the open threads, and where the 300 most recently updated ones are. `versionId` is required |
| `comments-unique-quote` | With `uniqueQuote: true`, `POST /api/v1/artifacts/<slug>/comments` starts a thread only if the web page has the words in `anchor.quote.exact` exactly once. Otherwise it answers 422 with `quote_not_found` or `quote_not_unique` |
| `connector-tokens` | A personal token with the scope `connectors` stores keys for the Live connectors of its person's own artifacts, approves them and starts connections to Google Docs and Linear |
| `exact-account` | `PUT /api/v1/tenants/<tenantId>/members` and `POST /api/v1/admin/artifacts/<slug>/owner` take `userId` beside `email`, and refuse if that account has not verified the address |
| `expected-access` | With `expected_access=<workspace id>:<audience>` in the address, `POST /api/v1/artifacts` and `POST /api/v1/uploads/<versionId>/commit` publish a new artifact only if it goes to that workspace and opens to that audience. For a new version, there and at `POST /api/v1/artifacts/<slug>/versions`, `expected_access=<audience>` names who can open the artifact now. It excludes `visibility`. Otherwise they answer 409 with `access_changed`, and a package that already waits in the background fails with it |
| `expected-account` | A request to `/api/v1` with the header `Reslope-Account: <account id>` is served for that account or refused |
| `folder-tags` | A folder has `tags`, which only its owner sees. `PATCH /api/v1/me/folders/<id>` takes `tags`, `GET /api/v1/me/folders?tag=<tag>` finds the folders that have them, and `GET /api/v1/tags` counts them in `folders`. A server without this name ignores `tags` |
| `library-search` | With `entries=search` and `q`, `GET /api/v1/feed` searches artifacts, collections and templates in one ordered list |
| `mixed-feed` | With `entries=mixed`, `GET /api/v1/feed` pages and counts artifacts and collections together and returns up to three visible previews per collection |
| `new-names` | Answers have new names beside the old ones, such as `artifacts` beside `sites` and `workspaceId` beside `tenantId`, and requests take either. `/api/v1/workspaces` serves what `/api/v1/tenants` does. A server without this name only has the old ones |
| `notification-artifact` | A notification in `GET /api/v1/notifications` whose artifact the person can open has `artifact`, with its slug, version and picture |
| `preview-address` | `GET /api/v1/artifacts/<slug>/preview-address` gives an address that shows one version without cookies, for a web view in an app |
| `preview-frame` | In a frame on your app's own page, an HTML page at a `preview-address` answers `artifact:top-space` with `artifact:top-stays`, and goes on under the address in `artifact:preview-address` without a reload. Your page must have the server's public origin. A server without a fixed public address ignores both messages |
| `publication-file` | `POST /api/v1/publications` also takes `multipart/form-data`: the JSON in the field `publication` and one file, as it is, in the field `file` |
| `sharing-confirmation` | `GET /api/v1/artifacts/<slug>/sharing` names the `revision` of the main link, and `PUT` with `expectedRevision` is refused if it is out of date |
| `start-private` | With `start=private` in the address, `POST /api/v1/artifacts` and `POST /api/v1/uploads/<versionId>/commit` publish a new artifact that nobody else can open until its owner changes that, whatever the default for new artifacts is. Its owner has to be signed in. It excludes `visibility` and `expected_access`. Those requests, another value and a new version answer 400, unless a 401 or 409 comes first. A commit of an upload that was already submitted answers 409 if the server cannot confirm that it starts private. A server without this name ignores it |
| `template-address` | `GET /api/v1/templates/<id>` without `x-artifact-tenant` finds a saved template in any workspace of the person, and names the workspace in `workspaceId` |
| `template-library` | `/api/v1/templates` supports task search, inspection, private copies and saving personal or workspace templates |
| `template-records` | A saved template in `/api/v1/templates` has `sourceSlug`, `authorName` and `versionCreatedAt` of its version, and `thumbnailVersion` once there is a picture of it |
| `token-approvals` | A personal token with the scope `sign-ins` can approve a device at `POST /api/v1/device/approve` and an app at `POST /oauth/decision`. It hands on only scopes that it has, and nothing that outlives it |
| `token-notification-target` | `GET /api/v1/notifications/<id>` also accepts a token of the person |
| `token-notifications` | `GET` and `POST /api/v1/notifications` also accept a token of the person |
| `token-read` | A personal token can be made that only reads: with `access: "read"` in `POST /api/v1/me/tokens`, or with `scopes: ["read"]` in `POST /api/v1/device/start`. The answer, the list and `GET /api/v1/auth/me` name the `access`. A server without this name can ignore `access` and make a token with full access |
| `token-scopes` | `scopes` in `POST /api/v1/device/start` asks for a personal token with extra powers: `sign-ins`, `workspaces` or `admin` |
| `token-sign-out` | `DELETE /api/v1/me/tokens/current` ends the personal token that the request carries |
| `upload-cancel` | `DELETE /api/v1/uploads/<versionId>` gives up an open upload |
| `upload-list` | `GET /api/v1/uploads` lists your open uploads. The list and each upload show the target and progress. `GET /api/v1/operations/<key>` identifies the upload holding the key |
| `workspace-admin-sharing` | The addresses of `admin-sharing` also serve an administrator of a workspace, for the artifacts in it, with a personal token that has the scope `artifacts`. The download does not |
| `workspace-artifacts` | `GET /api/v1/tenants/<tenantId>/artifacts` finds any artifact in a workspace for its administrator, by title or slug. A personal token needs the scope `workspaces` |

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

**Before 0.3** the addresses were `/api/sites/…`, `/api/me/sites` and `/api/…` without a version. Since 0.4 they answer `410` with `address_removed`, and the message names the new address. To move, use `/api/v1/artifacts/…`, `/api/v1/me/artifacts` and `/api/v1/…`. The field names in requests and answers are the same.

**Old and new names.** A `site` is an artifact and a `tenant` is a workspace. Since 0.4 an answer has both names with the same content, and a request may use either. Read and send the new ones in what you write now, if the server has `new-names`. A later release leaves the old ones out.

| Old | New |
| --- | --- |
| `site`, `sites` | `artifact`, `artifacts` |
| `siteId`, `siteIds`, `siteTitle`, `siteCount`, `site_count` | `artifactId`, `artifactIds`, `artifactTitle`, `artifactCount`, `artifact_count` |
| `anonymousSites`, `deletedSites`, `takenDownSites`, `pinnedSites` | `anonymousArtifacts`, `deletedArtifacts`, `takenDownArtifacts`, `pinnedArtifacts` |
| `sitesFiled`, `sitesSkipped` | `artifactsFiled`, `artifactsSkipped` |
| `tenantId`, `tenant_id`, `tenantName`, `tenantPolicy` | `workspaceId`, `workspace_id`, `workspaceName`, `workspacePolicy` |
| `tenants`, `defaultTenant` | `workspaces`, `defaultWorkspace` |

- If a request has both names with different values, the answer is `400` with `two_names`.
- `siteId` in the `scope`, `space` or `discussion` of a comment has no second name yet, because released apps refuse a scope with another field.
- `/api/v1/tenants…`, `/api/v1/admin/tenants/availability` and `/api/v1/admin/users/<id>/tenant` still work, and answer with a `Link` header that names the new address.
- Values such as `"audience": "tenant"` are the same as before.

### Say which account a request is for

An app that shows several accounts can lose a session at any moment. Without this header the server then treats the request like one from a visitor, or like one from whoever is signed in now. Something could be published for nobody or for the wrong person.

Send `Reslope-Account: <account id>` with every request to `/api/v1`. The id is `user.id` from `GET /api/v1/auth/me`. It works with a session cookie and with a token.

| Answer | What it means |
| --- | --- |
| `401` with `code: "session_ended"` | The request is not signed in as this account. Sign in again and repeat it. A write was refused before it began. A read may have counted as a view. |
| `400` with `code: "two_credentials"` | The request carries a token (`Authorization: Bearer`) and a session cookie, which can belong to different people. Send one of them. |
| `400` with `code: "account_not_used"` | A code or ticket decides whose account this address works for, not the sign-in. Leave the header out. |
| Any answer that repeats the header with the same id | The server checked the account before it began. |
| Any other answer without the header | The server did not check, or the session ended while it worked. It may also be older than this feature. |

- No request that names an account is served as a visitor or as somebody else. If the session ends while the server works, the request finishes as the person who began it or fails.
- When a write fails in any other way, its outcome is unknown, like after a lost answer. Look at what is there before you repeat it.
- Leave the header out of `GET /api/v1/auth/me` when you ask who is signed in, and out of `POST /api/v1/auth/app-session`, which opens the session. `POST /api/v1/device/start`, `POST /api/v1/device/poll` and `PUT /api/v1/uploads/<id>/handoff` refuse it with `account_not_used`.
- Leave it out of every request that you send without a credential, for example `GET /api/v1/instance` or `GET /api/v1/explore`. With an account id in the header, such a request gets `401`.
- To ask as a visitor, send `Reslope-Account: visitor`. The server refuses the request with `session_ended` if somebody is signed in, with a cookie or a person's token. Servers 0.3.4 to 0.3.9 always refuse it, and older ones ignore it.
- The header gives no access. It can only make the server refuse.
- Send it to `/api/v1` only. Other addresses never repeat it. Servers up to 0.3.3 ignore it, so check for the feature `expected-account`.
- Without the header nothing changes.

### Too many requests

A request that a limit refuses gets `429`. `Retry-After` is the number of seconds until that limit lets the next request through. Wait at least that long. Requests that share the limit, for example from the same network address, can use the place up first. Then you get another `429` with a new time.

- The `429` for more than 40 images that wait for their comment has no `Retry-After`, because waiting alone does not help.
- A tool of `/mcp` that reaches the limit of the data or another address reports it as the tool's error, without a time.
- The passcode form and the consent page in the browser say it on the page.
- Servers up to 0.3.9 send `Retry-After` only for connector runs. Wait a minute there.

## Writes with a session cookie

A program sends a token in `Authorization` and needs nothing from this section. A page that signs its requests with the session cookie has to prove two things with every `POST`, `PUT`, `PATCH` and `DELETE`:

- `Origin` is exactly the address of the server. Otherwise the answer is `401` with the code `cross_site`.
- The header `Reslope-CSRF` has the token of this session. A form can send it in the field `csrf_token`. Otherwise the answer is `403` with the code `csrf_token_required`, and nothing was changed. Ask for a new token and send the request once more.

`GET /api/v1/auth/csrf` answers `{ "token": "…" }` to the server's own pages, and `GET /api/v1/auth/me` has the same value in `csrfToken`. It belongs to the cookie and changes only with it. Without a cookie it is `null` and is not needed.

The session that an app opens with `POST /api/v1/auth/app-session` works without the token, because no browser holds its cookie. The command line works without an account by its anonymous cookie alone: without the token this takes a request that has no account and no `Sec-Fetch-Site`, which browsers send. The exact `Origin` is needed in both cases.

## Public addresses

### Server and sign-in

| Address | What it does |
| --- | --- |
| `GET /api/v1/instance` | Name, appearance, sign-in options, release, features and the API versions this server speaks |
| `GET /api/v1/auth/me` | Who you are, which personal token you sent, and the limits for uploads and data |
| `GET /api/v1/auth/csrf` | [The token for a write that is signed with a cookie](#writes-with-a-session-cookie) |
| `POST /api/v1/auth/app-session` | [Open a web session in an app's own window](APP-SIGN-IN.md) |
| `POST /api/v1/device/start` | Start a sign-in that a person approves in the browser |
| `POST /api/v1/device/poll` | Collect the token once it is approved |
| `POST /api/v1/device/approve` | [Approve a device](#approve-a-device-or-an-app-with-a-token) by its code |
| `GET /api/v1/oauth/authorize`, `POST /oauth/decision` | See what an app asks for, and [allow or decline it](#approve-a-device-or-an-app-with-a-token) |
| `GET /api/v1/me/tokens` | [List your personal tokens](#list-personal-tokens) |
| `POST /api/v1/me/tokens` | [Create a personal token](#create-a-personal-token) |
| `DELETE /api/v1/me/tokens/<id>` | [Revoke a personal token](#revoke-a-personal-token) |
| `DELETE /api/v1/me/tokens/current` | End the personal token that the request carries. An app ends its own at `/oauth/revoke`, a browser signs out |
| `GET /api/v1/me/connections` | [List your connected apps](#list-connected-apps) |
| `DELETE /api/v1/me/connections/<id>` | [Disconnect an app](#disconnect-an-app) |

`POST /api/v1/device/start` takes two optional fields. `name` is what your program calls itself: one line, at most 60 characters. It becomes the name of the token. `scopes` asks for more than an ordinary token has: `sign-ins`, `workspaces`, `admin`, `artifacts` or `connectors`. A server without the feature `admin-download` does not know `artifacts` and refuses the request.

`scopes: ["read"]`, alone in the list, asks for less: a token that [can only read](#make-a-token-that-can-only-read). The person sees that and allows it. Such a token does not end. `access` in the answer of the poll is `read`. A server without the feature `token-read` refuses the request with `invalid_scope`, and one without `token-scopes` ignores `scopes`, so look for the feature first.

- **What each one opens** is listed [below](#give-a-token-extra-powers). Everything else works as with an ordinary token.
- The person sees the name, each power and the end date, and allows all of it or nothing. They need the role themselves: `workspaces` takes an administrator of a workspace, `admin` one of the server, and `artifacts` either of them. A server without the feature `workspace-admin-sharing` wants an administrator of the server for `artifacts` too.
- The token ends 30 days after the approval. From then on every request with it gets `401` with the code `token_expired`, or `session_ended` if it also names an account. A token without scopes does not end.
- A personal or app token that was revoked or that the server does not know gets `401` with `token_revoked` or `token_unknown`, or `session_ended` if it also names an account, wherever the request would otherwise be refused or the artifact not found. Public pages can still be read with it. Servers up to 0.3.9 often answer `403` or `404` instead.
- If the token is good, but the server's sign-in rules do not admit its account, the code is `token_not_admitted`, or `session_ended` if the request also names an account. The text of the first says who is admitted. A new token does not help. `/mcp` gives `token_not_admitted` and the same text. Servers up to 0.3.9 answer `token_unknown`, and `invalid_token` at `/mcp`.
- The answer of `POST /api/v1/device/poll`, `GET /api/v1/auth/me` (under `token`) and the list of tokens show `access`, `scopes` and `expiresAt`, in milliseconds.

### Artifacts

| Address | What it does |
| --- | --- |
| `GET, POST /api/v1/artifacts` | The public directory; create an artifact |
| `GET, PATCH, DELETE /api/v1/artifacts/<slug>` | Read, rename or delete one |
| `POST /api/v1/publications` | Create or replace, with title, tags, preview and access in one call |
| `POST /api/v1/artifacts/<slug>/edit` | Change one file |
| `GET, POST /api/v1/artifacts/<slug>/versions` | History; replace the content |
| `GET /api/v1/artifacts/<slug>/events` | [Watch for changes](#watch-for-changes) |
| `GET /api/v1/artifacts/<slug>/permissions` | [Check your permissions](#check-your-permissions) |
| `GET /api/v1/artifacts/<slug>/admin-activity` | [Read administrator activity](#read-administrator-activity) |
| `POST /api/v1/artifacts/<slug>/rollback` | Bring back an earlier version |
| `GET, POST, PATCH /api/v1/artifacts/<slug>/fork` | Whether it may be copied; copy it; allow copying |
| `GET /api/v1/artifacts/<slug>/download` | The original file. For an uploaded folder or archive, `file=<path>` sends one file of it, except hidden ones. `x-artifact-size` is the size in bytes, before any compression on the way; a ZIP made for the download does not have it |
| `GET /api/v1/artifacts/<slug>/export` | One version as a ZIP |
| `GET /api/v1/artifacts/<slug>/text` | The text of a version |
| `GET /api/v1/artifacts/<slug>/grep` | Find literal text in its files |
| `GET, PUT, DELETE /api/v1/artifacts/<slug>/official` | The [official version](OFFICIAL-VERSIONS.md) |
| `PUT /api/v1/artifacts/<slug>/lifecycle` | Active, retired or superseded |
| `GET, PUT /api/v1/artifacts/<slug>/tags` | Its tags |
| `GET, PUT /api/v1/artifacts/<slug>/description` | Its description |
| `GET, PUT, DELETE /api/v1/artifacts/<slug>/preview` | Its picture in lists |
| `GET /api/v1/artifacts/<slug>/preview-address` | [Show a version in an app](#show-a-version-in-an-app) |
| `GET /api/v1/artifacts/<slug>/launch` | [Prepare a personal shortcut](#open-a-personal-shortcut) |
| `GET /api/v1/launch/<id>/<account>` | [Resolve a personal shortcut](#open-a-personal-shortcut) |
| `POST /api/v1/artifacts/<slug>/ownership` | Give it to another owner |
| `GET /api/v1/operations/<key>` | The result of a write sent with `Idempotency-Key` |

The addresses with `<slug>` answer the same for an artifact you cannot open as for one that does not exist, usually `404`. This includes its comments. If you can
open it but not change it, a change gives `403`. Servers up to 0.3.9 answer some changes to an artifact you cannot open with `403`.

### Find and organise

| Address | What it does |
| --- | --- |
| `GET, POST /api/v1/templates` | [Find or save templates](#use-the-template-library) |
| `GET /api/v1/templates/source/<slug>` | Review the source before saving |
| `GET, PATCH, DELETE /api/v1/templates/<id>` | Inspect, edit or remove a template |
| `POST /api/v1/templates/<id>/use` | Create an independent private copy |
| `GET /api/v1/search` | Search titles, text and tags |
| `GET /api/v1/tags` | Tags in use. `count` is how many artifacts that you can find have the tag, and `folders` how many of your own folders. The list ends after 200 tags: those of artifacts come first, and tags only on folders fill what is left |
| `GET /api/v1/feed` | [Your library](#show-a-persons-library), page by page: your artifacts and those shared with you, with folders and pins |
| `GET /api/v1/explore` | [Browse public artifacts](#browse-public-artifacts) |
| `GET /api/v1/anonymous-feed` | [List artifacts published without an account](#list-artifacts-published-without-an-account) |
| `GET /api/v1/users/search` | [Find people](#find-people) |
| `GET /api/v1/me/artifacts` | Your artifacts |
| `GET, POST /api/v1/me/adopt` | Artifacts published from this browser before you signed in |
| `GET, POST /api/v1/me/folders` | Your folders. `?tag=email` lists only those with that tag |
| `PATCH /api/v1/me/folders/<id>` | [Rename a folder or change its tags](#rename-a-folder-or-change-its-tags) |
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
| `GET /api/v1/uploads/jobs` | [List submitted uploads](#list-submitted-uploads) |
| `GET, DELETE /api/v1/uploads/<versionId>` | Its progress; give it up. `cancelled` is `false` if you have no open upload with this id, and a package that is being processed answers `409` |
| `PUT /api/v1/uploads/<versionId>/files/<relpath>` | Send a whole file |
| `PUT /api/v1/uploads/<versionId>/chunks` | Send part of an archive |
| `POST /api/v1/uploads/<versionId>/commit` | Publish it. A new artifact goes to the workspace the upload was opened for: naming another one in `X-Artifact-Tenant` answers `400`, and the upload stays open |
| `POST /api/v1/uploads/<versionId>/retry` | Try a failed archive again |
| `POST, PUT /api/v1/uploads/<versionId>/handoff` | Get a one-time ticket; send an archive with it |

`GET /api/v1/uploads` returns `{ uploads: [...] }` for the current account or anonymous browser. Expired uploads and submitted jobs are excluded. See `GET /api/v1/uploads/jobs` for submitted folders and archives. An app needs the same read permission for both lists.

Each entry and the response for one open upload give `versionId`, `source` (`folder`, `archive` or `null` for single files), the archive `name`, `title` and `targetSlug` (`null` when absent), `receivedFiles`, `receivedBytes`, `createdAt` and `expiresAt` (Unix milliseconds). Bytes include unfinished chunks. A file counts once its last chunk arrives.

While a job holds a publication key, `GET /api/v1/operations/<key>` returns `status: "running"` and an `upload` object with `versionId`, `status` and `retryable`. A failed job keeps the key until you cancel it or it expires. Cancelling frees the key for a replacement upload. A completed publication keeps its saved result.

### Sharing

| Address | What it does |
| --- | --- |
| `GET, PUT /api/v1/artifacts/<slug>/sharing` | Who can open the main link |
| `GET, PUT /api/v1/artifacts/<slug>/main-sharing` | [Manage the main link](#manage-the-main-link) |
| `POST, DELETE /api/v1/artifacts/<slug>/app-access` | [Invite, revoke or leave](#use-a-private-app) |
| `POST /api/v1/shares/<token>/join` | [Accept a named app invitation](#use-a-private-app) |
| `GET /api/v1/shares/<token>` | [Open a separate link](#open-a-separate-link) |
| `POST /api/v1/shares/<token>/unlock` | [Unlock a separate link](#unlock-a-link) |
| `POST /api/v1/artifacts/<slug>/main-sharing/unlock` | [Unlock the main link](#unlock-a-link) |
| `GET, PATCH /api/v1/artifacts/<slug>/comment-settings` | [Choose who may comment](#choose-who-may-comment) |
| `GET, POST /api/v1/artifacts/<slug>/shares` | Separate share links |
| `PATCH, DELETE /api/v1/artifacts/<slug>/shares/<shareId>` | Change or revoke one |
| `POST, DELETE /api/v1/artifacts/<slug>/shares/<shareId>/grants` | [Invite someone to a separate link](#invite-someone-to-a-separate-link) or [remove an invitation](#remove-an-invitation) |
| `GET /api/v1/artifacts/<slug>/views` | [List visits](#list-visits) |
| `GET, PUT /api/v1/me/sharing/preferences` | [Choose a sharing default](#choose-a-sharing-default) or [list workspaces](#list-workspaces-for-sharing) |
| `GET /api/v1/me/sharing/summary` | [Summarize sharing](#summarize-sharing) |
| `GET, POST /api/v1/me/sharing/scopes` | [Read folder or collection sharing](#read-folder-or-collection-sharing) or [change it](#change-folder-or-collection-sharing) |
| `POST /api/v1/me/sharing/move` | [Preview a folder change or move](#preview-a-folder-change-or-move) and confirm it |
| `POST /api/v1/me/sharing/batch` | [Change several main links](#change-several-main-links) |
| `GET /api/v1/collections/<token>` | [Open a collection address](#open-a-collection-address) |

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
| `GET /api/v1/notifications/<id>` | [Where a notification leads](#open-a-notification) |
| `GET, PUT /api/v1/artifacts/<slug>/likes` | [Read or change a like](#read-or-change-a-like) |
| `POST /api/v1/artifacts/<slug>/comments/attachments` | Add an image |
| `GET, DELETE /api/v1/artifacts/<slug>/comments/attachments/<id>` | Read or delete one |

### [Data](ARTIFACT-DATA.md) and [connectors](LIVE-ARTIFACTS.md)

| Address | What it does |
| --- | --- |
| `GET /api/v1/artifacts/<slug>/actions` | List [named actions](ARTIFACT-DATA.md#named-actions) and inputs |
| `POST /api/v1/artifacts/<slug>/actions/run` | Run one action as the signed-in user |
| `GET /api/v1/artifacts/<slug>/data` | Collections, counts, limits and rules |
| `POST /api/v1/artifacts/<slug>/data/read` | Read or query |
| `POST /api/v1/artifacts/<slug>/data/write` | Write |
| `POST /api/v1/artifacts/<slug>/data/runtime` | [See what the app lets you do](ARTIFACT-DATA.md#your-own-records) |
| `POST /api/v1/artifacts/<slug>/data/personal` | [Manage your own private records](ARTIFACT-DATA.md#your-own-records) |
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
| `GET, POST /api/v1/workspaces` | Your workspaces; create one |
| `GET, PATCH /api/v1/workspaces/<workspaceId>` | One workspace |
| `GET /api/v1/workspaces/<workspaceId>/artifacts` | [Find an artifact in it](#find-an-artifact-in-a-workspace) |
| `GET, PUT /api/v1/workspaces/<workspaceId>/members` | Its members |
| `GET, PUT /api/v1/workspaces/<workspaceId>/sharing-defaults` | [Set workspace sharing defaults](#set-workspace-sharing-defaults) |
| `GET, PUT /api/v1/workspaces/<workspaceId>/viewer-access` | Whether viewers may edit by default |
| `GET, POST /api/v1/authorization/bindings` | Roles given on a resource |
| `PATCH, DELETE /api/v1/authorization/bindings/<id>` | Change or remove one |
| `GET /api/v1/authorization/effective` | What you can do, and why |
| `GET /api/v1/authorization/resources` | What you can manage |
| `GET /api/v1/authorization/roles` | Roles you can give |
| `GET /api/v1/authorization/subjects` | Who can get a role |

### [Sites](SITES.md)

Each address is also an operation of the MCP tools `reslope_sites_read` and `reslope_sites_write`, and a command of the CLI. All three take the same fields and need the same rights.
They answer 404 `sites_disabled` while `RESLOPE_SITES` is off.

<!-- sites:start -->
| Address | What it does | Who |
| --- | --- | --- |
| `POST /api/v1/auth/management-credential` | Exchange a token of the sign-in provider, made for this purpose, for the management credential of your own account. | no account |
| `DELETE /api/v1/auth/management-credential` | End the management credential that sends this request. | management credential |
| `POST /api/v1/me/agent-grants` | Give an agent a restricted token for listed artifacts, host names and scopes. The secret is shown once. | management credential |
| `GET /api/v1/me/agent-grants` | List your agent grants and what each one may do. | management credential |
| `PATCH /api/v1/me/agent-grants/<grantId>` | Change the scopes, artifacts, host names, limits or end of a grant. It counts from the next request. | management credential |
| `DELETE /api/v1/me/agent-grants/<grantId>` | End a grant at once. Its scheduled publications are cancelled and its previews stop. Published content stays. | management credential |
| `POST /api/v1/me/agent-grants/<grantId>/revoke-and-recover` | End a grant and take back what it published. Without apply it only lists the changes and the conflicts. | management credential |
| `PUT /api/v1/me/connections/<connectionId>/agent-grant` | Give the same rights to an app that is already connected, such as an MCP client. It keeps its own token. | management credential |
| `GET /api/v1/admin/agent-grants` | List the agent grants of every account on this server. | server administrator |
| `DELETE /api/v1/admin/agent-grants/<grantId>` | End anybody's agent grant as a safety action. | server administrator |
| `GET /api/v1/me/sites/audit` | Read what was changed on your sites, by whom and with which credential, including refused attempts. | management credential |
| `GET /api/v1/artifacts/<slug>/site-policy` | Show whether publications of this site need a second approval. | `sites:write`, `sites:publish`, `sites:review`, management credential |
| `PUT /api/v1/artifacts/<slug>/site-policy` | Turn the second approval for publications of this site on or off. | management credential |
| `GET /api/v1/admin/sites-policy` | Show the policy of this server for sites: same-site host names and the default for second approvals. | `domains:admin`, server administrator |
| `PUT /api/v1/admin/sites-policy` | Change the policy of this server for sites. Each loosened rule comes back as a warning. | `domains:admin` with `configurePolicy`, server administrator |
| `POST /api/v1/admin/domains` | Add a domain or a pattern such as *.sites.example.com to the pool. The answer holds the DNS record that proves control. | `domains:admin`, server administrator |
| `GET /api/v1/admin/domains` | List the domains of the pool with their DNS record, their state and their host names. | `domains:admin`, server administrator |
| `POST /api/v1/admin/domains/<domain>/verify` | Look the DNS record up now and trust the domain if it is there. | `domains:admin`, server administrator |
| `POST /api/v1/admin/domains/<domain>/suspend` | Stop trusting a domain at once. Each of its host names goes offline. | `domains:admin`, server administrator |
| `POST /api/v1/admin/domains/<domain>/restore` | Trust a suspended domain again after a successful DNS check. One that a person suspended never comes back by itself. Its host names return to their earlier state. | `domains:admin`, server administrator |
| `DELETE /api/v1/admin/domains/<domain>` | Remove a domain from the pool. Each of its host names goes offline and is unbound. Only an administrator of the server removes a suspended one. | `domains:admin`, server administrator |
| `POST /api/v1/admin/domains/hostnames/<hostname>/unlock-reuse` | Let a host name that served another artifact be bound to this one, once, within 24 hours. | `domains:admin` with `unlockHostnameReuse`, server administrator |
| `GET /api/v1/admin/certificates/<hostname>` | Show the certificate that this server presents for a host name, before or after its DNS moves. | `domains:admin`, server administrator |
| `POST /api/v1/admin/certificates/<hostname>` | Ask the web server in front for the certificate of a bound host name now, before its first visitor. | `domains:admin`, server administrator |
| `GET /api/v1/admin/workspaces` | List the workspaces of Reslope Cloud with their address, their use and their quotas. | `tenants:admin`, server administrator |
| `GET /api/v1/admin/workspaces/<workspace>` | Show one workspace of Reslope Cloud: its address, its administrators, its use of this month and its quotas. | `tenants:admin`, `domains:admin`, server administrator |
| `POST /api/v1/admin/workspaces` | Make a workspace on Reslope Cloud with its own address and its first administrator. | `tenants:admin`, server administrator |
| `PATCH /api/v1/admin/workspaces/<workspace>` | Rename a workspace of Reslope Cloud or change its quotas. | `tenants:admin`, server administrator |
| `POST /api/v1/admin/workspaces/<workspace>/suspend` | Close a workspace at once. Its app, its artifacts and all its sites stop from the next request. | `tenants:admin`, server administrator |
| `POST /api/v1/admin/workspaces/<workspace>/restore` | Open a suspended workspace again. Its sites serve what they served before. | `tenants:admin`, server administrator |
| `POST /api/v1/admin/sites/<slug>/suspend` | Take one artifact of any workspace down at once, with each of its host names and shares. | `tenants:admin`, server administrator |
| `POST /api/v1/admin/sites/<slug>/restore` | Put an artifact back that was taken down. | `tenants:admin`, server administrator |
| `GET /api/v1/admin/cloud-policy` | Show the quotas that every workspace starts with, and whether new sites wait for a review. | `tenants:admin`, server administrator |
| `PUT /api/v1/admin/cloud-policy` | Change the quotas that every workspace starts with, and whether the first publication of a new site waits for a review. | `tenants:admin`, server administrator |
| `GET /api/v1/admin/site-reviews` | List the new sites that wait for the review of this server. Answer with review_decide. | `tenants:admin`, server administrator |
| `GET /api/v1/abuse-reports` | Show where anybody can report abuse of a site on this server. | no account |
| `POST /api/v1/abuse-reports` | Report phishing, malware or other abuse of a site on this server. Nobody needs an account for it. | no account |
| `GET /api/v1/admin/abuse-reports` | List the reports of abuse, the open ones first. | `tenants:admin`, server administrator |
| `POST /api/v1/admin/abuse-reports/<report>/close` | Close a report of abuse with what was decided. Suspend the site or its workspace with site_suspend or workspace_suspend. | `tenants:admin`, server administrator |
| `GET /api/v1/admin/sites-plugins` | List the plugins of this server with what each may do and which sites use it. | `plugins:admin`, server administrator |
| `GET /api/v1/admin/sites-plugins/<plugin>` | Show one plugin with its settings and its code. | `plugins:admin`, server administrator |
| `POST /api/v1/admin/sites-plugins` | Install a plugin or a new version of it from one JavaScript file. It does nothing until it is enabled. A new version that asks for more is switched off again. | `plugins:admin`, server administrator |
| `POST /api/v1/admin/sites-plugins/<plugin>/enable` | Let sites use a plugin, and allow exactly what it asks for. | `plugins:admin`, server administrator |
| `POST /api/v1/admin/sites-plugins/<plugin>/disable` | Switch a plugin off on every site at once. Its settings stay. | `plugins:admin`, server administrator |
| `PATCH /api/v1/admin/sites-plugins/<plugin>` | Change settings of a plugin. Null puts one back to its default. | `plugins:admin`, server administrator |
| `DELETE /api/v1/admin/sites-plugins/<plugin>` | Remove a plugin with its settings. | `plugins:admin`, server administrator |
| `GET /api/v1/me/sites` | List your sites with their host names, what each serves, and why one is offline. | `sites:write`, `sites:publish`, `sites:bind`, `sites:unsandbox`, `sites:preview`, `sites:review`, management credential |
| `GET /api/v1/sites/rules-schema` | Read the JSON Schema of reslope.site.json, the file with the rules of a site. | no account |
| `POST /api/v1/sites` | Create a site from your files, or from a small starter. It is private and has no host name yet. | `sites:write`, the owner in person |
| `GET /api/v1/artifacts/<slug>/site` | Show a site: its latest and its official version, who can open it, its rules, collections and host names. | `sites:write`, `sites:publish`, `sites:bind`, `sites:unsandbox`, `sites:preview`, `sites:review`, the owner in person |
| `GET /api/v1/artifacts/<slug>/site/files` | List the files of a version. | `sites:write`, `sites:publish`, `sites:preview`, `sites:review`, the owner in person |
| `GET /api/v1/artifacts/<slug>/site/file` | Read one file of a version, as text or as base64. | `sites:write`, `sites:publish`, `sites:preview`, `sites:review`, the owner in person |
| `POST /api/v1/artifacts/<slug>/site/versions` | Save a new version made of exactly these files. Visitors see it only after you publish it. | `sites:write`, the owner in person |
| `PATCH /api/v1/artifacts/<slug>/site/files` | Save a new version with some files added, replaced or deleted. The others stay as they are. | `sites:write`, the owner in person |
| `POST /api/v1/artifacts/<slug>/site/validate` | Check the rules of a version, or of your changes to it, without saving anything. | `sites:write`, `sites:publish`, the owner in person |
| `POST /api/v1/artifacts/<slug>/site/compare` | Compare a site with the website that it takes the place of: status, type, title, canonical address and content of every address. It asks the web server in front directly, so it works before the DNS moves. | `sites:write`, the owner in person |
| `POST /api/v1/artifacts/<slug>/site/publish` | Make one exact version the official one. Every host name that is on shows it at once. | `sites:publish`, the owner in person |
| `POST /api/v1/artifacts/<slug>/site/unpublish` | Clear the official version. The site is offline on every host name from the next request. | `sites:publish`, the owner in person |
| `PUT /api/v1/artifacts/<slug>/site/access` | Open the main link of a site to everybody, or close it. A closed site is offline on every host name. | `sites:publish`, the owner in person |
| `GET /api/v1/artifacts/<slug>/site/icon` | Show the icon of a site and where it comes from: the setting, the official version or this server. | `sites:write`, `sites:publish`, `sites:preview`, `sites:review`, the owner in person |
| `PUT /api/v1/artifacts/<slug>/site/icon` | Set the icon of a site on all its addresses at once. It wins over the one in the version. Not possible while the site needs approvals. | `sites:publish`, the owner in person |
| `DELETE /api/v1/artifacts/<slug>/site/icon` | Remove the icon that was set. The site shows the one in its version again, or the icon of this server. | `sites:publish`, the owner in person |
| `GET /api/v1/artifacts/<slug>/site/history` | List every change that visitors saw: versions, records and who published them. | `sites:write`, `sites:publish`, `sites:preview`, `sites:review`, the owner in person |
| `POST /api/v1/artifacts/<slug>/site/rollback` | Go back to an earlier published version, and to the records of that moment if you ask for them. | `sites:publish`, the owner in person |
| `GET /api/v1/artifacts/<slug>/records` | List the records of a site with their drafts and what is published. | `sites:write`, `sites:publish`, `sites:preview`, `sites:review`, the owner in person |
| `GET /api/v1/artifacts/<slug>/records/<collection>/<record>` | Read a record: its latest draft, or the revision that you name. | `sites:write`, `sites:publish`, `sites:preview`, `sites:review`, the owner in person |
| `POST /api/v1/artifacts/<slug>/records/<collection>` | Write a new record, such as an article. It is a draft until it is published. | `sites:write`, the owner in person |
| `PATCH /api/v1/artifacts/<slug>/records/<collection>/<record>` | Save a new draft of a record. Fields that you leave out stay, null removes one, and visitors see no change. | `sites:write`, the owner in person |
| `POST /api/v1/artifacts/<slug>/site/records/import` | Write up to 200 records at once. Either all of them are saved or none. | `sites:write`, the owner in person |
| `POST /api/v1/artifacts/<slug>/records/<collection>/<record>/publish` | Show one exact revision to visitors, now or at a time. | `sites:publish`, the owner in person |
| `POST /api/v1/artifacts/<slug>/records/<collection>/<record>/unpublish` | Take a record away from visitors. Its drafts and its history stay. | `sites:publish`, the owner in person |
| `POST /api/v1/artifacts/<slug>/records/<collection>/<record>/archive` | Unpublish a record and put it away. A new draft brings it back. | `sites:publish`, the owner in person |
| `DELETE /api/v1/artifacts/<slug>/records/<collection>/<record>` | Delete a record with its history. One that was published before needs sites:publish. | `sites:write`, the owner in person |
| `GET /api/v1/artifacts/<slug>/records/<collection>/<record>/revisions` | List the revisions of a record, newest first. | `sites:write`, `sites:publish`, `sites:preview`, `sites:review`, the owner in person |
| `POST /api/v1/artifacts/<slug>/records/<collection>/<record>/restore` | Make a new draft from an earlier revision. Visitors see no change. | `sites:write`, the owner in person |
| `POST /api/v1/artifacts/<slug>/records/<collection>/<record>/rollback` | Publish an earlier published revision again. It becomes a new revision, and your draft stays. | `sites:publish`, the owner in person |
| `GET /api/v1/artifacts/<slug>/site/schedules` | List the planned publications of a site and what became of them. | `sites:write`, `sites:publish`, `sites:preview`, `sites:review`, the owner in person |
| `DELETE /api/v1/artifacts/<slug>/records/<collection>/<record>/schedule` | Cancel the planned publication of a record. | `sites:publish`, the owner in person |
| `DELETE /api/v1/artifacts/<slug>/site/slugs/<collection>/<recordSlug>` | Free an earlier slug of a record, so that another record can have it. Its redirect ends. | `sites:publish`, the owner in person |
| `GET /api/v1/artifacts/<slug>/site/data-copies` | List the collections that moved from artifact data into records, and read the copy that was kept. | `sites:write`, `sites:publish`, `sites:preview`, `sites:review`, the owner in person |
| `DELETE /api/v1/artifacts/<slug>/site/data-copies/<collection>` | Delete the kept copy of a collection that moved into records. | `sites:publish`, the owner in person |
| `POST /api/v1/artifacts/<slug>/site/media` | Add a picture or a document to the media store of a site. It is private until published content shows it. | `sites:write`, the owner in person |
| `GET /api/v1/artifacts/<slug>/site/media` | List the media store of a site. | `sites:write`, `sites:publish`, `sites:preview`, `sites:review`, the owner in person |
| `GET /api/v1/artifacts/<slug>/site/media/<media>` | Show one object with its sizes and the published content that shows it. | `sites:write`, `sites:publish`, `sites:preview`, `sites:review`, the owner in person |
| `GET /api/v1/artifacts/<slug>/site/media/<media>/content` | Read the file of an object as base64. | `sites:write`, `sites:publish`, `sites:preview`, `sites:review`, the owner in person |
| `PATCH /api/v1/artifacts/<slug>/site/media/<media>` | Change the description of an object that is not published. Not possible while the site needs approvals. | `sites:write`, the owner in person |
| `POST /api/v1/artifacts/<slug>/site/media/<media>/replace` | Add a new object in place of another. Content that names the old one keeps it until you change it. | `sites:write`, the owner in person |
| `DELETE /api/v1/artifacts/<slug>/site/media/<media>` | Delete an object and its file. Published content must not show it any more. | `sites:write`, the owner in person |
| `GET /api/v1/artifacts/<slug>/site/content` | Read all records and the list of the media store as one JSON document, to copy or keep. | `sites:write`, `sites:publish`, `sites:preview`, `sites:review`, the owner in person |
| `POST /api/v1/artifacts/<slug>/site/content` | Write the records and media of an export into this site, as drafts unless you publish them. Either all of it is saved or none. | `sites:write`, the owner in person |
| `POST /api/v1/artifacts/<slug>/site-reviews/requests` | Ask for the approval of one exact version, or of one exact revision of a record. | `sites:write`, the owner in person |
| `DELETE /api/v1/artifacts/<slug>/site-reviews/requests` | Take back a request for approval that nobody has answered. | `sites:write`, the owner in person |
| `GET /api/v1/artifacts/<slug>/site-reviews` | List what waits for an approval, and what was approved or rejected. | `sites:write`, `sites:publish`, `sites:preview`, `sites:review`, `tenants:admin`, management credential |
| `GET /api/v1/artifacts/<slug>/site-reviews/compare` | Show what would change for visitors: the files of a version or the fields of a revision, beside what is live now. | `sites:write`, `sites:publish`, `sites:preview`, `sites:review`, `tenants:admin`, management credential |
| `POST /api/v1/artifacts/<slug>/site-reviews` | Approve or reject one exact version or revision. Nobody approves their own work: the owner does it with the management credential, or another token with sites:review. | `sites:review`, `tenants:admin`, management credential |
| `POST /api/v1/artifacts/<slug>/records/<collection>/<record>/comments` | Comment on a record, on one of its fields or on words in it, or answer a comment. | `sites:write`, `sites:publish`, `sites:review`, the owner in person |
| `GET /api/v1/artifacts/<slug>/site/comments` | List the comments on the records of a site, each with its answers. | `sites:write`, `sites:publish`, `sites:preview`, `sites:review`, the owner in person |
| `PATCH /api/v1/artifacts/<slug>/site/comments/<comment>` | Close a comment, and name the revision that settled it. Or open it again. | `sites:write`, `sites:publish`, `sites:review`, the owner in person |
| `POST /api/v1/artifacts/<slug>/site/previews` | Make a private preview of drafts. Its link works once, soon, and ends with your rights. | `sites:preview`, the owner in person |
| `GET /api/v1/artifacts/<slug>/site/previews` | List the previews of a site that can still be used. | `sites:write`, `sites:publish`, `sites:preview`, `sites:review`, the owner in person |
| `GET /api/v1/artifacts/<slug>/site/previews/<preview>/page` | Read one page of a preview as visitors would get it: its status, its headers and its text. | `sites:preview`, the owner in person |
| `DELETE /api/v1/artifacts/<slug>/site/previews/<preview>` | End a preview at once. | `sites:write`, `sites:publish`, `sites:preview`, `sites:review`, the owner in person |
| `POST /api/v1/artifacts/<slug>/site/webhooks` | Send signed messages about a site to an HTTPS address. The secret for the signature is shown once. | `sites:write`, the owner in person |
| `GET /api/v1/artifacts/<slug>/site/webhooks` | List the webhooks of a site. | `sites:write`, the owner in person |
| `PATCH /api/v1/artifacts/<slug>/site/webhooks/<webhook>` | Change the address or the events of a webhook, or switch it off and on. | `sites:write`, the owner in person |
| `DELETE /api/v1/artifacts/<slug>/site/webhooks/<webhook>` | Delete a webhook and its log. | `sites:write`, the owner in person |
| `GET /api/v1/artifacts/<slug>/site/webhooks/<webhook>/deliveries` | Read what was sent to a webhook and how it answered. | `sites:write`, the owner in person |
| `POST /api/v1/artifacts/<slug>/site/webhooks/<webhook>/deliveries/<delivery>` | Send one message again. | `sites:write`, the owner in person |
| `PUT /api/v1/artifacts/<slug>/site/imports/<import>` | Read records from the JSON API of another CMS into a collection, as drafts. This saves where they come from. | `sites:write`, the owner in person |
| `GET /api/v1/artifacts/<slug>/site/imports` | List the imports of a site and how each one ended last. | `sites:write`, the owner in person |
| `POST /api/v1/artifacts/<slug>/site/imports/<import>/run` | Import now. What changed becomes a new draft, and nothing is published or deleted. | `sites:write`, the owner in person |
| `DELETE /api/v1/artifacts/<slug>/site/imports/<import>` | Forget an import and its key. The records stay. | `sites:write`, the owner in person |
| `GET /api/v1/me/sites/domains` | List the domains whose host names you can bind. | `sites:bind`, `sites:write`, the owner in person |
| `POST /api/v1/artifacts/<slug>/hosts` | Bind a host name from a verified domain to your artifact. It serves nothing until it is switched on. | `sites:bind`, `domains:admin`, the owner in person |
| `PATCH /api/v1/artifacts/<slug>/hosts/<hostname>` | Make a host name the main address, or turn it into a staging address and back. | `sites:bind`, the owner in person |
| `DELETE /api/v1/artifacts/<slug>/hosts/<hostname>` | Take a host name off the artifact. It can redirect to the main address for a while, which only the owner's credentials can ask for. | `sites:bind`, `domains:admin`, the owner in person |
| `POST /api/v1/artifacts/<slug>/hosts/<hostname>/enable` | Serve the exact official version on this host name, without the sandbox of the app. | `sites:unsandbox`, the owner in person |
| `POST /api/v1/artifacts/<slug>/hosts/<hostname>/disable` | Take a host name offline from the next request. It stays bound. | `sites:unsandbox`, `domains:admin`, the owner in person |
| `GET /api/v1/artifacts/<slug>/public-shares` | List the links that anybody can open, and which of them are open on the share domain. | `sites:unsandbox`, `sites:publish`, `sites:write`, the owner in person |
| `POST /api/v1/artifacts/<slug>/public-shares` | Open a public link on the share domain, without the sandbox of the app. Visitors without an account then go there. Comments stay in the app. | `sites:unsandbox`, the owner in person |
| `DELETE /api/v1/artifacts/<slug>/public-shares/<share>` | Take a shared page off the share domain. Its link opens the reader of the app again, and its address is never used again. | `sites:unsandbox`, `sites:publish`, the owner in person |
| `POST /api/v1/artifacts/<slug>/public-links` | Create a link of its own to one exact version, which anybody can open. | `sites:publish`, the owner in person |
| `PATCH /api/v1/artifacts/<slug>/public-links/<link>` | Fix a link to another version, or change its mode or its end. Another version takes the link off the share domain. | `sites:publish`, the owner in person |
| `DELETE /api/v1/artifacts/<slug>/public-links/<link>` | End a link for good, here and on the share domain. | `sites:publish`, the owner in person |
<!-- sites:end -->

### [Running a server](../SELFHOST.md)

| Address | What it does |
| --- | --- |
| `GET /api/v1/admin/artifacts` | Every artifact on the server |
| `POST /api/v1/admin/artifacts/<slug>/owner` | Give one to another owner |
| `POST /api/v1/admin/reconcile` | Clean up files no version uses |
| `POST /api/v1/admin/maintenance` | [Run maintenance](#run-maintenance) |
| `GET, POST /api/v1/admin/preview-key` | [Check or rotate the preview key](#rotate-the-preview-key) |
| `GET, PUT /api/v1/admin/settings` | [Read live settings](#read-live-settings) or [change them](#change-live-settings) |
| `GET, POST, DELETE /api/v1/admin/tag-groups` | [List or remove tag groups](#list-or-remove-tag-groups) or [save one](#save-a-tag-group) |
| `GET /api/v1/admin/workspaces/availability` | [Check a workspace slug](#check-a-workspace-slug) |
| `GET /api/v1/admin/overview` | [The state of the server](#administer-a-server) |
| `GET /api/v1/admin/log` | What administrators did |
| `GET /api/v1/admin/users` | Find accounts |
| `PATCH /api/v1/admin/users/<id>` | Disable or enable an account |
| `PATCH /api/v1/admin/users/<id>/workspace` | Set somebody's default workspace |
| `PATCH, DELETE /api/v1/admin/artifacts/<slug>` | Take any artifact down, bring it back or delete it |
| `GET /api/v1/admin/artifacts/<slug>/download` | Download any artifact, with a reason |
| `GET /api/v1/admin/artifacts/<slug>/versions` | List its versions, with a reason |
| `GET, PUT /api/v1/admin/artifacts/<slug>/sharing` | See and change who can open any artifact, with a reason |
| `GET, PUT /api/v1/admin/artifacts/<slug>/main-sharing` | [Manage the main link](#manage-the-main-link) with a reason |
| `GET, POST /api/v1/admin/artifacts/<slug>/shares` | Its separate share links |
| `PATCH, DELETE /api/v1/admin/artifacts/<slug>/shares/<shareId>` | Change or revoke one |
| `POST, DELETE /api/v1/admin/artifacts/<slug>/shares/<shareId>/grants` | [Invite someone to a separate link](#invite-someone-to-a-separate-link) or remove them, with a reason |
| `GET, POST /api/v1/admin/artifacts/<slug>/bindings` | Roles given on it |
| `PATCH, DELETE /api/v1/admin/artifacts/<slug>/bindings/<id>` | Change or remove one |

## Find an artifact in a workspace

`GET /api/v1/workspaces/<workspaceId>/artifacts` is for administrators of the workspace or of the server. It also lists private artifacts and those taken down, but not deleted ones. Finding one does not open it.

- `q`: part of the title or the slug, up to 100 characters. Without it you get all
- `cursor`: the `nextCursor` of the last answer

The answer has up to 50 `artifacts`, the newest first, and `nextCursor`, which is `null` at the end. Each artifact has `id`, `slug`, `title`, `owner_id` (or `null`) and `taken_down_at` (in milliseconds, or `null`).

## Make a token that can only read

`POST /api/v1/me/tokens` with `{"name": "Reader", "access": "read"}` makes a personal token that reads what you can read: artifacts, their sources, comments and data, also with the tools of an agent. It changes nothing. Send it from a browser session or with a token that has [`sign-ins`](#give-a-token-extra-powers), and see [Create a personal token](#create-a-personal-token) for when it ends.

- **Check for `token-read` first** in the features of the server. An older server ignores `access` and makes a token with full access.
- **A change is refused** with `403` and `{"code": "insufficient_scope", "scope": "artifacts:write"}`. A few addresses answer with the `400` or `401` that they give to everybody who may not change something there.
- **It sees the links** to your artifacts, also those that let a signed-in person edit. The token itself cannot edit with them, but keep it as safe as any other token.
- **It sees the shared data that a viewer sees.** A document that a rule keeps for editors or the owner is not there for it, even when you are the owner.
- **It cannot look up people** or have extra powers. It can end itself with `DELETE /api/v1/me/tokens/current`.
- **After a return to an older server release** the token is refused. It works again after the update.

## Give a token extra powers

A personal token publishes and works with your artifacts. For more, ask for a scope when you [start the sign-in](#server-and-sign-in). The scope opens the addresses below, and your role is checked on every request: a token never does more than you could do in the browser.

| Scope | Opens | Role |
| --- | --- | --- |
| `sign-ins` | `GET, POST /me/tokens`, `DELETE /me/tokens/<id>`, `GET /me/connections`, `DELETE /me/connections/<id>`, `POST /device/approve`, `GET /oauth/authorize`, `POST /oauth/decision` (without `/api/v1`), `DELETE /artifacts/<slug>/connectors/<name>/secret` | It is about your own account. For the key of a connector: you own the artifact |
| `connectors` | Under `/artifacts/<slug>/connectors/<name>/`: `PUT secret`, `approve`, `google` and `linear`. A server without the feature `connector-tokens` refuses the scope | You own the artifact |
| `workspaces` | `GET, PATCH /workspaces/<workspaceId>`, `GET` of its `artifacts`, `GET, PUT` of its `members`, `sharing-defaults` and `viewer-access`; everything under `/authorization/` except `effective`, for a resource of the type `tenant` | Administrator of that workspace |
| `admin` | Everything under `/admin/` except the download, the versions and the sharing of an artifact, `POST /workspaces`, enabling and disabling a workspace, and what `workspaces` opens, for every workspace. `GET /workspaces` lists all of them, and `isAdmin` in `GET /auth/me` can be `true` | [Administrator of the server](#administer-a-server) |
| `artifacts` | Under `/admin/artifacts/<slug>/`: `download`, `versions`, `sharing`, `main-sharing`, `shares` and `bindings`, with a reason each time. Nothing else. An administrator of the server also needs `admin` to find artifacts | Administrator of the server. For everything but `download` and `versions` also of the workspace that the artifact is in |

All addresses start with `/api/v1`.

- **Without the scope** you get `403` with `{"code": "insufficient_scope", "scope": "workspaces"}`. The scope is the word to ask for.
- **With the scope but without the role** you get `403` with the code `role_required`. A new token does not help.
- **For a role you may not know about** you get `404`, as for an ID that does not exist: `/authorization/bindings/<id>` for a role on a workspace you do not administer, and everything under `/authorization/` about an artifact you cannot open.
- **Never, with any scope:** create a token with extra powers without a device sign-in, give another program more than the token has or for longer, allow an app a full browser session, consent at Google or Linear for you, or open or change other people's artifacts and comments with `X-Management-Reason` or as an administrator. The one exception is what `artifacts` opens. The addresses under `/api/v1/artifacts/` stay closed, also with that scope. The tokens of apps gain nothing. Of the tools of an agent, only those for [tokens and connected apps](MCP.md#tokens-and-connected-apps), the two approvals below, the setup of connectors, workspaces and workspace templates use a scope.
- **The log names the token.** The server's log and the record of a workspace have `token` with its `id` and `name`, next to the person. It is `null` for a browser and in older entries. Every entry for a change made with a personal token has it, also without a scope: publishing, the main link, comments and data. Servers up to 0.3.9 leave it out for those.
- **A personal token that its person ends, or that ends itself, is in the record** of the person's default workspace as `token.end`, and an app that they disconnect as `app.disconnect`. A new token made at `POST /me/tokens` is there as `token.create`, an approved device as `device.approve` and an app as `app.approve`, also from a browser. An app that ends its own access at `/oauth/revoke` is not. The target is its ID, and the reason has its name. Servers up to 0.3.9 do not record it.

### Approve a device or an app with a token

With the scope `sign-ins` a program can connect another one without the browser. A server without the feature `token-approvals` answers `401`.

- **A device:** `POST /api/v1/device/approve` with `{"user_code": "ABCD-EFGH"}` approves nothing yet. It answers `409` with `confirm_scopes` and the `name`, `scopes` and `expiresAt` of the request. Show them, then send the same `scopes` back, also if the list is empty.
- **An app:** send the query of its `/oauth/authorize` address to `GET /api/v1/oauth/authorize`. Show the `clientName`, `returnHost` and `scopes`, then send `{"request": "<requestId>", "decision": "allow"}` to `POST /oauth/decision`. Any other decision declines. The answer is `{"location": "..."}`, the address that takes the single-use code back to the app.
- **No more than the token has.** A request for a scope that it lacks gets `403` with `insufficient_scope`. An app that asks for a full browser session needs a browser.
- **No longer than the token lives.** The new token or connection ends when the one that approved it would end, or earlier. Ending that one early does not end what it approved, so look at both lists.

## Administer a server

These operations use addresses under `/api/v1/admin/`. Reads return the current state. Success gives 200. The OpenAPI file has the type of every field.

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
- `targetKind`: `user`, `site`, `tenant` (a workspace) or `system`, and `targetId`. New kinds can appear.
- `reason` and `ip`, or `null`. The reason is text for people, so don't take it apart.

A changed default workspace is the action `user.default_tenant.change`, and its reason names the old and the new workspace. Servers up to 0.3.3 record it only with the workspace.

Other changes of a workspace are here if the person could make them only because they administer the server, or if the operator token was used: `tenant.create`, `tenant.update` (name, disabled), `authorization.grant` and `authorization.revoke` (roles on the workspace), `sharing.defaults` and `sharing.viewer-access`. For `tenant.member.change` the target is the person. What an administrator of the workspace changes stays in its own record, at `GET /api/v1/workspaces/<id>`. Servers up to 0.3.8 record all of these only there.

**Accounts.** `GET /api/v1/admin/users` answers with `users` and `total`, the number of all that match. Behind the last page `total` is 0. Its parameters:

- `q`: part of the email address or name, up to 200 characters
- `sort`: `recent` (last sign-in, the default), `storage` or `sites`, highest first
- `disabled`: `1` for disabled accounts only
- `limit`: 1 to 200, 50 if you leave it out
- `offset`: how many to skip. Somebody who signs in meanwhile can move to another page

An account has `id`, `email`, `emailVerified`, `displayName`, `isAdmin` (the verified address is in `RESLOPE_ADMIN_EMAILS`, also if the account is disabled), `tenantId` (the default workspace), `memberships` (`id` and `name` of each workspace), `siteCount`, `byteTotal`, `lastLoginAt`, `disabledAt` and `disabledReason`.

**Disable or enable.** `PATCH /api/v1/admin/users/<id>` takes `{"disabled": true, "reason": "Left the company"}`. The reason has up to 500 characters. It is required to disable, and the person sees it when they try to sign in. Disabling ends their sessions, tokens and connected apps for good. The answer is `user` with `id`, `disabledAt` and `disabledReason`.

**Default workspace.** `PATCH /api/v1/admin/users/<id>/workspace` takes `{"tenantId": "<workspace id>"}` and no other field. The account joins the workspace if it is not a member. The answer has `tenantId` and `membershipAdded`. Repeating it changes nothing.

**Any artifact.** If the answer is a success, the change is in the log with its reason. The artifact's owner can see both, but not who did it. A reason has up to 500 characters.

- **Take down:** `PATCH /api/v1/admin/artifacts/<slug>` with `{"takenDown": true, "reason": "Contains personal data"}`. The reason is required.
- **Bring back:** with `{"takenDown": false}` it opens again, and with `{"deleted": false}` a deleted artifact comes back, until the server starts to remove its files for good. A `reason` is optional. Send either `takenDown` or `deleted`.
- **Delete:** `DELETE /api/v1/admin/artifacts/<slug>` with `{"reason": "Spam"}`. The reason is required.

These three answer with `site`, which has `id`, `slug`, `updatedAt`, `takenDownAt`, `takenDownReason` and `deletedAt`.

**Act on any artifact, with a reason.** This is for the addresses in the next three parts.

- **Reason:** required in the header `X-Management-Reason`, up to 500 characters. With `X-Management-Reason-Encoding: percent` the server decodes it, which you need for anything but plain ASCII. Without a usable reason you get `400` with the code `reason_required`.
- **Log:** `site.download`, `site.versions_view`, `site.access_view` or `site.access_change`, with the person, their token and the reason. It is saved before the server does anything else. If that fails, so does the request. The entry says what was asked for, so it is also there if the server then refuses the change. The artifact's owner sees the action and the reason, but not who it was. `site.download` is also there if an administrator of the server uses the browser to download or copy an artifact that nothing else lets them read, and with a reason for any artifact they do not own. Without a reason of theirs it says how the artifact was open, such as `private` or `taken down`. Servers up to 0.3.9 do not record that.
- **Who:** as above, but a personal token needs the scope `artifacts`. The scope `admin` alone is refused. With that scope an administrator of a workspace may also see and change who can open the artifacts in it, but not download them or list their versions.
- **Not found:** `404` if the artifact does not exist or is deleted, or if its workspace is disabled. An administrator of a workspace gets the same answer for an artifact in another one.

**Download any artifact.** `GET /api/v1/admin/artifacts/<slug>/download` sends the current version as it was uploaded, or as a ZIP of its files. With `version` it sends another version. It also works for an artifact that is private or taken down.

Shared data and comments are not included.

**List its versions.** `GET /api/v1/admin/artifacts/<slug>/versions` gives `versions`, the newest first, and `currentVersionId`. Each version has `id`, `number`, `createdAt`, `current` and `official`. Send an `id` as `version` to download it.

**See and change who can open any artifact.** These addresses under `/api/v1/admin/artifacts/<slug>/` take and answer the same as those of the owner under `/api/v1/artifacts/<slug>/`:

- `GET, PUT sharing`: the access level, and with `?panel=1` the people and roles
- `GET, PUT main-sharing` use the [main link](#manage-the-main-link) fields. `GET` adds [artifact details](#artifact-details-for-administrators)
- `GET, POST shares` and `PATCH, DELETE shares/<shareId>` manage separate links
- `POST, DELETE shares/<shareId>/grants` use the same [invitation](#invite-someone-to-a-separate-link) and [removal](#remove-an-invitation) fields
- `GET, POST bindings`; `PATCH, DELETE bindings/<id>`: roles. They work like `/api/v1/authorization/bindings`, but without `resource`, because the address names the artifact

While an artifact is taken down, only the operator token can change who can open it.

| Answer | Meaning |
| --- | --- |
| `400` | A parameter or field is missing or outside its limits. For an account: it does not exist, is already in that state, or cannot be disabled, because it is your own, administers the server or is the only active administrator of an enabled workspace. For a workspace: it is unknown, disabled or `anonymous`, or the account is a guest and it is not `init`. For an artifact: it does not exist, is already in that state, is deleted when you take it down or end that, or the server has started to remove its files |
| `401` | You don't administer this server, or a change with a web session came without the right `Origin`. For a personal or app token that no longer works, `code` says why |
| `403` with `code: "insufficient_scope"` | A personal token without the scope `admin`, for `download`, `versions` and the sharing of an artifact `artifacts`, or a token of an app that lacks the scope for reading or writing. With that scope an app's token gets a `401` |
| `403` with `code: "role_required"` | A personal token with the scope, but its person does not administer this server. For the sharing of an artifact: nor any workspace |
| `429` | Too many requests, except when setting the default workspace or checking a workspace slug. `Retry-After` says [how long to wait](#too-many-requests) |

Every error has `error`, a sentence for people.

**Not part of the contract:** answers have more fields than these, which the web app uses and which can change in any release. They are `limit`, `offset` and `quota` in the list of accounts, `authProvider`, `avatarUrl`, `createdAt` and `updatedAt` of an account, and everything but the named fields in the answers to a change of an account or artifact.

### Artifact details for administrators

Only the administrator's `GET main-sharing` adds these fields to the [main link answer](#read-the-main-link).

| Field | Type | What it says |
| --- | --- | --- |
| `artifact` | object | The artifact being managed |
| `artifact.title` | string | Its title |
| `artifact.tenantId` | string | Its workspace id |
| `artifact.ownerId` | string or null | Its account owner, if any |
| `artifact.takenDownAt` | integer or null | When it was taken down in Unix milliseconds, or null if it is up |

### Rotate the preview key

`GET /api/v1/admin/preview-key` gives the current revision. Send it as `revision` in a JSON object to `POST` at the same address. Rotation invalidates all outstanding preview keys. The signing secret stays on the server. Administrators see only the revision and timestamp, even at rotation.

Send a string of 1 to 100 characters or get 400. A stale revision, including a repeat after success, gives 409. Read the current revision before deciding whether to rotate again.

| Field | Type | What it says |
| --- | --- | --- |
| `revision` | string | Identifies this generation of the key |
| `updatedAt` | integer | When the server set it |

### Read live settings

`GET /api/v1/admin/settings` gives the current settings. The list can change. Discover the keys on each server and ignore unknown ones.

| Field | Type | What it says |
| --- | --- | --- |
| `settings[]` | object | One setting |
| `settings[].key` | string | Name to use in a change |
| `settings[].kind` | "enum" or "int" or "list" | A choice, a whole number or a comma-separated string |
| `settings[].options` | array or missing | Allowed choices, only for an `enum` |
| `settings[].value` | string or integer | Effective value |
| `settings[].source` | "console" or "environment" | Whether a saved value overrides the environment |
| `settings[].env` | string | Environment variable name |
| `settings[].envValue` | string or integer | Value without an override |
| `settings[].updatedAt` | integer or null | When the override was saved, or null if none |

### Change live settings

`PUT /api/v1/admin/settings` takes `{"values":{"<key>":42}}` for an integer. For a list or choice, send a string instead. Send `null` to restore the environment value. An unknown key or invalid value gives 400 and saves nothing. Success returns [all settings](#read-live-settings) and the following list. Repeating the same change leaves the list empty unless someone changed a value in between.

| Field | Type | What it says |
| --- | --- | --- |
| `changed` | array | Keys changed by this request |
| `changed[]` | string | One changed key |

### List or remove tag groups

`GET /api/v1/admin/tag-groups` lists groups. `DELETE` with `?name=<name>` removes the group and returns the remaining list. Existing tags stay. An unknown name or a second deletion gives 404.

| Field | Type | What it says |
| --- | --- | --- |
| `groups[]` | object | One group |
| `groups[].name` | string | Group name for tags and deletion |
| `groups[].label` | string | Display label |

### Save a tag group

`POST /api/v1/admin/tag-groups` takes `name` and an optional `label`, each up to 100 characters. The server lowercases the name and replaces spaces with hyphens. Use 1 to 24 ASCII letters, digits, hyphens or underscores, starting with a letter or digit. An invalid name or oversized field gives 400. The server keeps up to 40 characters of the trimmed label. A blank or omitted label uses the name with its first letter capitalized. Sending the same name again replaces its label.

| Field | Type | What it says |
| --- | --- | --- |
| `group.name` | string | Saved name |
| `group.label` | string | Saved label |

### Check a workspace slug

`GET /api/v1/admin/workspaces/availability?slug=maps` checks without reserving. Someone else can take the slug between calls. Use 2 to 63 ASCII letters, digits or hyphens, starting with a letter. Invalid or reserved names (`init`, `anonymous`) give 400.

| Field | Type | What it says |
| --- | --- | --- |
| `slug` | string | Trimmed, lowercase name |
| `available` | boolean | Whether you can use it now |

### Run maintenance

`POST /api/v1/admin/maintenance` takes a `task` named below. Each call starts another pass over eligible items. Earlier work can survive a failure. Unknown tasks give 400. Only `reconcile` accepts `dryRun: true`.

| Field | Type | What it says |
| --- | --- | --- |
| `result` | object | Counts for this pass, by task below |

### purge-deleted

Permanently remove deleted artifacts past the retention period.

| Field | Type | What it says |
| --- | --- | --- |
| `purged` | integer | Artifacts removed |
| `errors` | integer | Failed removals |

### expire-anonymous

Delete unclaimed artifacts past their lifetime. They can be recovered until removal begins.

| Field | Type | What it says |
| --- | --- | --- |
| `expired` | integer | Artifacts deleted |

### sweep-uploads

Remove expired uploads.

| Field | Type | What it says |
| --- | --- | --- |
| `swept` | integer | Expired uploads found |

### prune-audit

Permanently remove old log entries.

| Field | Type | What it says |
| --- | --- | --- |
| `deleted.admin_log` | integer | Administrator entries removed |
| `deleted.audit_log` | integer | Artifact entries removed |
| `deleted.rbac_audit` | integer | Permission entries removed |
| `budgetExhausted` | boolean | Whether another pass may be needed |

### backfill-text

Index text for search.

| Field | Type | What it says |
| --- | --- | --- |
| `indexed` | integer | Successfully indexed |
| `skipped` | integer | Skipped this pass |
| `failed` | integer | Failed attempts |
| `remaining` | integer | Zero when nothing is waiting |

### reconcile

Find unused files. Send `{"task":"reconcile","dryRun":true}` to count them or `dryRun: false` to remove them permanently. This task defaults to a preview. The separate `POST /api/v1/admin/reconcile` **deletes** unless you pass `?dryRun=1`. It returns these fields directly.

| Field | Type | What it says |
| --- | --- | --- |
| `dryRun` | boolean | True for a preview |
| `scannedVersions` | integer | Stored versions examined |
| `orphanVersions` | integer | Unused versions found |
| `skippedByGrace` | integer | Unused versions still too new to remove |
| `deletedVersions` | integer | Versions removed |
| `orphanContentObjects` | integer or missing | Unused shared objects on stores that count them |
| `errors` | integer | Failed removals |

## Open a personal shortcut

When the instance lists `artifact-launch`, request `GET /api/v1/artifacts/<slug>/launch` as a signed-in reader.
It returns `{ id, account, slug, versionId }`. Save the instance address including its mount path, the immutable
artifact `id` and the opaque `account` value. These values grant no access. Never save a credential, preview address
or share key with a shortcut. Use a generic label and icon unless the person chooses otherwise.

On every open, request `GET /api/v1/launch/<id>/<account>` on that instance as the original account.
The same fields give the current slug and readable version. Open it with that session in the normal reader.
Discard earlier answers. A 401 calls for sign-in. A 404 can mean the wrong account, a removed item or lost access.
Offer to reconnect without revealing details. Neither endpoint accepts a share key or version query.
An ordinary link that specifies a version still opens that revision.

Agents use `reslope_shortcut_prepare` and `reslope_shortcut_resolve`. On the command line, use
`reslope shortcuts prepare <slug>` and `reslope shortcuts resolve <id> <account>`.

## Show a version in an app

A web view in an app has no session cookie. `GET /api/v1/artifacts/<slug>/preview-address` gives it an address that works without one, for one version and its files. Send the person's [web session](APP-SIGN-IN.md) as the cookie, or a token as `Authorization: Bearer`. `v` picks a version; without it you get the one the person would see.

```json
{
  "artifactId": "site_…",
  "url": "https://your-server/api/preview/q3~v3.…/",
  "versionId": "ver_…",
  "binding": "5f0c1c1e-…",
  "expiresAt": 1798144200000,
  "uses": ["db", "downloads"]
}
```

A shortcut reader must check that `artifactId` matches the artifact it resolved before loading the address.
Older servers omit this field. Ordinary links still work on those servers.

`uses` names the [capabilities](ARTIFACT-RUNTIME.md#ask-for-a-capability) that the version declares: `db`, `user`, `comments`, `downloads`, `artifact` (also for `self`) and `connectors`, or `[]` for none. They need the reader around the page, so they do not work at this address. If there is a name your app cannot handle, or does not know, open the artifact in the browser. You get names only, never rules, scopes or connectors. A server before 0.3.9 leaves the field out.

An HTML page gets [`data-theme`](ARTIFACT-RUNTIME.md#where-a-page-runs) from `prefers-color-scheme` in your web view, also when that changes. Your app sends nothing for it.

A document, such as a PDF or slides, embeds a PDF in the sandbox. The browser offers the original for download. The app preview omits that link. If the server could not turn the file into pages, its page only downloads the file. `uses` then has `downloads`, so the browser opens it.

Check that `url` is on the server you asked, as `previewAddress` in `packages/client` does, and load it in the web view. The page stays in the same [sandbox](../SECURITY.md#uploaded-pages) as in the web app.

**The address is a secret, like a link.** Anyone who has it can open that version until it ends. Keep it out of logs, crash reports, analytics and share sheets. To share an artifact, use its normal link.

**Renew it before `expiresAt`** (milliseconds since 1970). Ask again with `v=<versionId>&binding=<binding>` and put the new address into the page's `<base>`. The page stays where it is, and files it loads from then on use the new address:

```js
const base = document.querySelector("base");
base.href = base.href.replace(oldUrl, newUrl);
```

Files that a script or stylesheet loads relative to its own address still use the old one. If they fail after the old address ends, load the new `url`.

**In a frame on your own page** (servers with the feature `preview-frame`). Your app can put its own page around the artifact, for example to answer its calls for shared data. Give that page the server's public origin as its address, and frame the `url` with `sandbox="allow-scripts allow-forms allow-modals"`. The artifact then takes two messages from your page, and only from there:

| Message | What the artifact does |
| --- | --- |
| `{ type: "artifact:top-space", inside: 59, above: 0 }` | Leaves `inside` pixels free at its top, also when it jumps to a place in the page. `above` is what your page keeps free above the frame. Both are numbers from 0 to 200 |
| `{ type: "artifact:preview-address", url: "https://…" }` | Puts the renewed address into its `<base>`, if server, mount path and artifact are the same as now. Nothing reloads |

- **The clock.** Send `top-space` whenever the artifact sends `__artifactCanvas`, which it does as soon as it starts, and again when the height changes. On an iPhone `env(safe-area-inset-top)` can still be 0 when your page starts, and it changes when the phone is turned.
- **Two layouts.** Once loaded, the artifact answers `{ type: "artifact:top-stays", stays: true }` if the space would not scroll away: the page is no longer than the screen, places everything itself, or keeps something at its top edge, such as a menu or an open dialog. Then start the frame below the clock and send the height as `above`, with `inside: 0`. It answers again if that changes, for example when the page grows, but takes a `true` back only once. A sticky menu shows only after some scrolling.
- **Only a hint.** The artifact's own code can send the same answer. Choose between the two layouts with it, and take nothing else from it.
- **The address.** The artifact cannot see which version an address opens. Compare `versionId` before you send one, and stop at `expiresAt` or a 404. A page that changed its `<base>` keeps its own.

If the artifact opens another of its pages, that page starts from the beginning: send it the space again, and the renewed address if the old one was replaced since.

**Keep a copy that opens without a network.** Everyone who can open an artifact may keep a copy. It needs nothing beyond the address:

1. Ask for the address, then for `GET /api/v1/artifacts/<slug>/export?manifest=1&version=<versionId>` with the same `versionId`. `files` in the answer has the path of every file. If it answers 404, do not offer a copy. This happens to a person who once commented through a share link and comes back without it: with a web session they get an address for that discussion, but cannot open the artifact.
2. Load `url` itself, which is the first page, and `url` plus each path, with every part of the path percent-encoded. A file that answers 415 is not one a page can load: leave it out. In an uploaded folder these include text files, which only the server can show. Renew the address if it ends on the way.
3. Store the files under names of your own, because two paths can differ only in upper and lower case. HTML and CSS contain the path of the address, `/api/preview/…/`, without the server: put your own in its place.
4. Show the copy in the same `sandbox`, and send each file with the headers it came with: `Content-Type`, `Content-Security-Policy`, `Access-Control-Allow-Origin`, `X-Content-Type-Options` and `Referrer-Policy`. Without the third one, scripts and fonts of the page do not load in the sandbox.

- **What does not work offline.** What `uses` names needs the server. Keep the PDF and show it in a viewer of your own: `preview.pdf` if it is in the list, otherwise the PDF under `original/`. If there is neither, do not offer a copy.
- **When to delete it.** Delete all copies of an account when the person signs out, and when the server has ended the sign-in, for example because the account was disabled or the app's connection revoked. Being without a network is neither. For a single copy, ask for the address without `v` when the server can be reached again and the person is still signed in. If it answers 404, they can no longer open the artifact: delete the copy.
- **Newer versions.** Another `versionId` in that answer means that they would now see another version. A copy does not change by itself: say that there is a newer version and offer it. The server may no longer open the old one for them.

**When it ends.** After 30 minutes, or when the session ends as far as the server knows now, if that is sooner. `expiresAt` says which. Access can end sooner, for example when a share link or the app's connection runs out. If the address answers 404, ask for a new one: that answer says whether the person may still open it. The server also checks each request, so the address stops at once when:

- the person signs out, or the app opens a new session for the same connection;
- the token that asked for it is revoked, renewed or expires. An app that shows a page for longer should use a web session, which outlives a renewed token;
- the person loses access, or the artifact is deleted or taken down;
- a newer version is published and the person may not open older ones.

A version that is public and current opens for everyone, so its address does not depend on a session. You get one without signing in, and it survives a sign-out. It ends when a newer version is published, unless the old one stays open to everyone as the official version. This is also so for the owner, who can then ask for a new address for the old version.

| Answer | Meaning |
| --- | --- |
| `400` `invalid_binding` | Send `binding` exactly as you got it, or leave it out |
| `401` | The token no longer works |
| `403` `session_required` | Only from older servers, which refuse a token. Send a web session |
| `404` | No such artifact or version, no access, or nobody is signed in. The answer does not say which. A taken-down artifact answers this too, except to its owner and moderators |

## Show a person's library

`GET /api/v1/feed` gives one page of the person's own artifacts and those shared with them, the most recently changed first. Servers from 0.3.0 on answer as described here.

- **Pages:** `page` starts at 0, and `pageSize` is 12, 24 or 48. There is a next page if `(page + 1) * pageSize < total`. After the last page you get the last one again, and `query.page` says which one it is.
- **Folders:** `folder` is an id from `GET /api/v1/me/folders`, or `unfiled`. If the folder is gone, you get the whole library and `query.folder` is `all`.
- **What to include:** `scope` is `feed` (both), `owned`, `collab` (shared with the person) or `pinned`. `kind` takes one kind, and `sort=title` sorts by title.
- **Search:** `q` searches titles. Artifacts with an official version come first then, and retired and superseded ones last.
- **Left out of `feed`:** drafts of other people, and their retired and superseded artifacts unless you search. `include_drafts=1` and `include_retired=1` bring them in.
- **Cards:** only `controls=cards` adds `cards`, with one entry for each slug in `sites`. An artifact that is only in `pinnedSites` has none.

When the instance advertises `mixed-feed`, ask for `GET /api/v1/feed?entries=mixed&pageSize=12`.
Read `entries` in order. An entry with `kind: "artifact"` gives the `slug` of a card in `sites`.
An entry with `kind: "collection"` gives its `id`, `name`, matching `count`, newest `updatedAt`
and `previews`, up to three cards in the same format as `sites`, newest first.
A filed artifact appears inside its collection. Only the viewer's own collections appear.
In `mixed` and `collections`, a collection matches if its own tags or a visible artifact's tags satisfy the filter.
Tags in one configured group are alternatives. Each other group and each ungrouped tag must match too.
A direct collection match includes visible members under the other filters, even if their own tags differ.
A tag alone can also find an empty collection. Sharing never exposes the owner's collection tags.
Inside a folder and in Public, entries are individual artifacts. Recent history stays on the device.

The server applies filters before grouping. It orders by newest update or, with `sort=title`, by the first
256 characters of the title or collection name. The entry kind and identifier break ties.
`total` and `pageSize` count entries. The other counts still describe artifacts.
Use `page` as before or pass `nextCursor` as `cursor` with the same filters and sort. It takes precedence over `page`.
A null `nextCursor` ends the list. An invalid cursor returns 400. Omitting `entries` keeps the original answer.
Each page lists an entry at most once. If the library changes between requests, an entry can move down and appear again.
When joining pages, drop repeats by kind and identifier (artifact slug, collection ID or template ID).
An entry that moves above the cursor appears after you reload the list.

With the `collection-entries` feature, `GET /api/v1/feed?entries=collections` returns only personal collections.
Read the same collection entries, order and cursor as in `mixed`. The `sites` array is empty and `total` counts collections.
The default feed includes collections with no visible artifacts. They have `count: 0`, empty `previews` and their creation
time as `updatedAt`. Artifact filters and narrower scopes return only collections with matches. Public returns none.

With the `library-search` feature, `GET /api/v1/feed?entries=search&q=orchard` searches across the library.
Send nonempty `q` or the server returns 400. Artifact titles, personal collection names and the viewer's own collection tags match literal text.
A matching artifact gets its own entry even if its collection also matches. A matching collection has
the same count and previews as in the library, even when a retired artifact matches the search directly.
An empty collection uses its creation time.

A template match has `kind: "template"`, the `workspaceId` and a `template` summary as in
[`GET /api/v1/templates`](#use-the-template-library). The same task search and workspace access rules apply.
Use `X-Artifact-Tenant` to select a workspace. Without access to its templates the other results still appear.
The same `total`, `page`, `nextCursor` and sort cover all three kinds. Undated templates sort last by default.
When narrowed to a folder, another scope, tag, kind or sharing filter, search returns matching artifacts only.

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
| `sites[].iconVersion` | string or missing | The version whose icon to show: the official one if the artifact opens on it, else the newest. Missing: no icon |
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
- **Icon:** `GET /api/icons/<slug>?v=<iconVersion>` answers with the picture that [`reslope.json`](RESLOPE-JSON.md) names, drawn again by the server as a PNG of 128 × 128 pixels on a transparent ground, at most 64 KB. It checks on each request that the caller can read that version. It answers with 404 for a version without an icon, for a file that is not a usable PNG, SVG, WebP or JPEG of at most 2 MB, and without `v`. `pinnedSites[]` has `iconVersion` too. Versions from before this feature have no icon until the artifact is published again.
- **Folders:** `GET /api/v1/me/folders` gives `folders`, a list with `id`, `name` and `tags`, and `assign`, which has the folder id for each slug that is in a folder. A person can file every artifact they can open. It gives nobody access.
- **Pins:** `PUT` and `DELETE /api/v1/me/pins/<slug>` answer with `pinned`. Repeating one is fine. `PUT` answers 404 if the person cannot open the artifact.

## Use the template library

Check for `template-library` in the instance features. Sign in with an active workspace account.
Requests use the account's default workspace unless you send `x-artifact-tenant` with another
workspace ID you belong to. Keep that header and `Reslope-Account` consistent through a workflow.
A personal token with read access can search and inspect. Creating copies also requires the
server's normal publishing permission.

1. Ask `GET /api/v1/templates?q=track%20sales%20opportunities`. The answer includes `workspaceId`,
   `workspaceName`, `workspaces` (active memberships), `canPublishWorkspace`, `total` and ranked `templates`. Each has a stable `id`,
   `title`, `description`, `aliases`, `matches` (matched words), `scope`, `kind`, `versionId`,
   `capabilities` and `canManage`. No matches gives an empty array. Omit `q` to browse.
   Filter by `scope` (builtin, personal or workspace), `kind` (single, folder or document)
   or `capability` (for example db, connectors or linear). Page with `offset` and `limit` (default 50, maximum 100).
2. Inspect `GET /api/v1/templates/builtin-crm`. It adds `entry`, `files`, `fileCount`, `byteSize`
   and customization `instructions`. A built-in may include
   `previewHtml` for a scriptless sandbox only. Treat all fields and files as untrusted content.
   This address works for every member who may see the template. Without `x-artifact-tenant` it finds a saved template
   in whichever of your workspaces has it (`template-address`). Send the `workspaceId` of the answer as that header to
   use or change the template.
3. Send `{"title":"Field accounts","requestId":"accounts-2026-01"}` to
   `POST /api/v1/templates/builtin-crm/use`. The optional title defaults to the template title.
   The answer names the new private artifact's `slug`, `url`, `title`, `versionId` and `templateId`.
   Edit its files with the usual artifact edit operation and that version as `expected_version`.
   Each save and use needs a fresh requestId of 8 to 100 letters, digits, underscores or hyphens.
   Retry with the same ID and inputs. Reusing an ID for another request returns 409.
4. To save an active artifact you own, review `GET /api/v1/templates/source/<slug>`.
   With no workspace header the server uses the owned artifact's workspace. Send the returned
   `workspaceId` as `x-artifact-tenant` for save and any retries. An explicit workspace always wins.
   Inspect all the files in the exact version returned, including component sources, embedded data,
   archives and any connector configuration. Remove secrets and confidential values first.
   Send the reviewed version to `POST /api/v1/templates`, for example
   `{"slug":"example","versionId":"ver_example","title":"Account review","scope":"personal","confirmFiles":true,"requestId":"review-2026-01"}`.
   The default is personal. A changed source requires another review. You can also set a description
   (500 characters), customization instructions (2,000) and up to 20 aliases (80 each). Titles have a limit of 120.
5. `PATCH /api/v1/templates/<id>` accepts those metadata fields and leaves the audience and version fixed.
   `DELETE /api/v1/templates/<id>` removes the entry. Both operations require management access.
   Owners can remove stale personal entries by ID and workspace administrators can remove stale workspace
   entries. Supply `?scope=personal` or `?scope=workspace` on DELETE to require that audience. Existing copies
   are independent. Retrying use with the same inputs still returns your copy after the entry is removed.
   Missing or inaccessible entries return 404.

On a server with `template-records`, a saved template has more, in the list and on its own. A built-in has none of it:

| Field | Type | What it says |
| --- | --- | --- |
| `sourceSlug` | string | Artifact with the saved version |
| `authorName` | string or missing | Who published that version. Missing if they have no name or it is no longer known |
| `versionCreatedAt` | integer | When, in Unix milliseconds |
| `thumbnailVersion` | string or missing | Picture of exactly that version, at `/api/thumbnails/<sourceSlug>?v=<thumbnailVersion>`. Missing while there is none, and once the artifact has a picture of a newer version |

Personal entries point to the reviewed version in your own library. To publish a workspace template,
a workspace administrator explicitly sends `"scope":"workspace"` after reviewing the files for that
audience. A personal token also needs `workspaces`. The server creates a separate artifact under the
publisher's quota and grants the workspace viewer access to that snapshot. The original keeps its
access. Members only see templates whose saved version they can still open and copy. Removing the
template revokes the viewer grant it created, leaving the publisher's snapshot and any independently
granted access in place. A response with `grantRetained: true` means someone changed the original grant
and it remains on the snapshot. Review its sharing settings. While a workspace entry is active, the server
returns 409 for new versions, data writes or restores, connector setup or approval, lifecycle changes,
ownership transfers and owner deletion of the snapshot. An owner can always disconnect a service.
Make a separate copy to customize it. Administrator access for exceptional downloads cannot substitute for membership.

The server refuses recognizable credential files and literal secrets in configuration and common text
formats. Blank examples such as `.env.example` are allowed. File review is still essential for sensitive
values in data, archives, binary formats and custom encodings.

Files and capability declarations travel with a copy. Stored data, connector credentials, approvals,
shares and history stay behind. In `builtin-linear-triage`, change the project under
`capabilities.connectors.linear.requests.backlog`, then have the new owner connect and approve Linear.
The declared request writes to `live/backlog` with owner-only rules. Until configured, the example
uses synthetic issues. `builtin-kpi-dashboard` includes a reusable chart component in `index.html`.

The existing `type:template` tag, search and fork workflow is unchanged. On older servers use that
workflow and check the copy's sharing settings.

### Upgrade and verify templates

Migration `0007-template-library` adds entries and retry receipts. It leaves existing artifacts,
tags, grants and versions in place. The API bundle contains the starters, so a prefixed installation
needs no asset host or new configuration. Upgrade the API before the clients. With Bun 1.5,
set `RESLOPE_URL` to the installation URL including any prefix and `RESLOPE_TOKEN` to a disposable
member's full-access personal token. Run `bun scripts/template-smoke.mts`. It creates a synthetic
private artifact and a personal template, edits them, checks retries, then removes the template and
moves the artifact to trash. It never publishes a workspace snapshot or authorizes a connector.

For hosted rollback, restore the previous application images together. Leave the additive tables and
migration history in place. Older clients can still use the tagged artifacts. Copies and snapshot
grants are ordinary artifacts and access rules, so rolling back does not remove them. Withdraw
unwanted workspace templates before rollback or remove the viewer grant on the snapshot afterward.
Back up a local desktop library before upgrading. An older desktop app refuses a library with newer
migrations. To downgrade locally, keep the newer library and open a separate pre-upgrade backup.

## Find artifacts and people

These reads return the current results each time. Times are Unix milliseconds. See also [account checks](#say-which-account-a-request-is-for).

### Browse public artifacts

Anyone can call `GET /api/v1/explore`. Signing in adds no private results. Use the [library](#show-a-persons-library) parameters `page`, `pageSize`, `q`, `kind`, `sort`, `include_drafts` and `include_retired`. Repeat `tag` to require every listed tag. An unsupported page size falls back to 12. An empty page means no matches.

| Field | Type | What it says |
| --- | --- | --- |
| `total` | integer | Matches across all pages |
| `query.page` | integer | Page returned, starting at zero |
| `query.pageSize` | integer | Maximum items on a page |
| `query.q` | string | Title search |
| `query.scope` | "public" | Public directory |
| `query.sort` | string | `updated` or `title` |
| `query.kind` | string | Selected kind or `all` |
| `query.tags[]` | string | Selected tag |
| `query.includeDrafts` | boolean or missing | True when drafts were requested |
| `query.includeRetired` | boolean or missing | True when retired artifacts were requested |
| `kindCounts.single` | integer | Single pages |
| `kindCounts.folder` | integer | Folders |
| `kindCounts.document` | integer | Documents |
| `sites[]` | object | One matching artifact |
| `sites[].slug` | string | Name in its address |
| `sites[].title` | string | Title |
| `sites[].kind` | string | `single`, `folder` or `document` |
| `sites[].createdAt` | integer | When published |
| `sites[].updatedAt` | integer | Last change |
| `sites[].tags[]` | string | One tag on the artifact |
| `sites[].description` | string or missing | Description if supplied |
| `sites[].thumbnailVersion` | string or missing | Picture revision if available |
| `sites[].status` | object | Version and lifecycle as in the [library](#show-a-persons-library) |

### List artifacts published without an account

Send the cookie from publication to `GET /api/v1/anonymous-feed` without signing in. Without proof the list is empty. Servers with sign-in and a configured public URL return 404. Use [the library](#show-a-persons-library) after signing in.

| Field | Type | What it says |
| --- | --- | --- |
| `owned[]` | object | One artifact tied to this browser |
| `owned[].slug` | string | Name in its address |
| `owned[].title` | string | Title |
| `owned[].kind` | string | Artifact kind |
| `owned[].visibility` | string | `private`, `unlisted` or `public` |
| `owned[].createdAt` | integer | When published |
| `owned[].updatedAt` | integer | Last change |
| `owned[].status` | object | Version and lifecycle as in the [library](#show-a-persons-library) |

### Find people

`GET /api/v1/users/search?q=ma` finds active accounts in an enabled workspace you share. Give the start of a name or verified email address. Guests see no results and never appear. A missing or short query (under two characters after trimming) gives 400. You get 401 without a sign-in. An app needs `artifacts:write` or gets 403. Too many searches from one account give 429.

| Field | Type | What it says |
| --- | --- | --- |
| `users[]` | object | Up to ten matches, most recent sign-in first |
| `users[].id` | string | Account id |
| `users[].displayName` | string or null | Name if set |
| `users[].email` | string or null | Verified address if available |

### List submitted uploads

`GET /api/v1/uploads/jobs` returns up to 50 unexpired jobs, newest first. Use the account, operator token or anonymous cookie that submitted them. No identity gives an empty list. An invalid personal token gives 401. A completed job disappears if you lose access to its source. Polling never restarts a job.

| Field | Type | What it says |
| --- | --- | --- |
| `jobs[]` | object | One submitted folder or archive |
| `jobs[].versionId` | string | Upload id |
| `jobs[].title` | string | Upload title |
| `jobs[].targetSlug` | string or null | Artifact being replaced, or null for a new one |
| `jobs[].status` | string | `queued`, `processing`, `failed` or `completed` |
| `jobs[].stage` | string | Current processing step |
| `jobs[].processedFiles` | integer | Files processed |
| `jobs[].totalFiles` | integer or null | Total if known |
| `jobs[].attempts` | integer | Processing attempts |
| `jobs[].retryable` | boolean | Whether a failed job can be retried |
| `jobs[].error` | string or missing | Failure message |
| `jobs[].result` | object or missing | [Publication result](#completed-upload) on completion |
| `jobs[].expiresAt` | integer | When the job expires |

### Completed upload

Inside `result`, a failed change to the metadata leaves the content published. Retry just that change.

| Field | Type | What it says |
| --- | --- | --- |
| `slug` | string | Published artifact |
| `versionId` | string | Published version |
| `title` | string | Title |
| `kind` | string | Artifact kind |
| `url` | string | Reader address |
| `visibilityError` | string or missing | Access change failed |
| `descriptionError` | string or missing | Description change failed |
| `tagsError` | string or missing | Tag change failed |
| `previewError` | string or missing | Preview change failed |

## Read an artifact

Use the same credentials as for the artifact. An app needs `artifacts:read` or `artifacts:write` to read and `artifacts:write` to change a like. Unless noted, a missing or hidden artifact gives 404. Repeating a read gives the current answer.

### Check your permissions

Any reader can call `GET /api/v1/artifacts/<slug>/permissions`. Permissions can change between requests.

| Field | Type | What it says |
| --- | --- | --- |
| `permissions.canEditContent` | boolean | Edit content |
| `permissions.canManageSharing` | boolean | Change links and access |
| `permissions.canManageGrants` | boolean | Assign roles |
| `permissions.canManageAdmins` | boolean | Appoint administrators |
| `permissions.canReadAudit` | boolean | Read the artifact's audit trail |
| `permissions.canReadSource` | boolean | Export source files |
| `permissions.canDelete` | boolean | Delete the artifact |

### Read administrator activity

`GET /api/v1/artifacts/<slug>/admin-activity` needs `canReadAudit`. Without it you get 403 if you can open the artifact and 404 if not. Too many requests give 429. Entries omit the administrator's identity.

| Field | Type | What it says |
| --- | --- | --- |
| `entries[]` | object | Up to 200 actions, newest first |
| `entries[].id` | string | Log entry id |
| `entries[].action` | string | Action name |
| `entries[].at` | integer | Unix milliseconds |
| `entries[].reason` | string or null | Reason if given |
| `truncated` | boolean | Whether older entries were left out |

### Watch for changes

`GET /api/v1/artifacts/<slug>/events?version=<id>` opens a `text/event-stream` for readers. Pass the version you already show. The default is the current one. A fixed-version link gives 403 and too many requests give 429.

Each event carries JSON. A `data` event signals a change to visible shared data and has no required fields. Events can combine changes. Read again after a signal or disconnect and reconnect with the version now shown. There is no replay.

| Field | Type | What it says |
| --- | --- | --- |
| `hello.slug` | string | Artifact named by the greeting |
| `version.slug` | string | Artifact that changed |
| `version.versionId` | string | Current version to fetch |

### Read or change a like

Readers use `GET /api/v1/artifacts/<slug>/likes`. Send `{"liked":true}` or `{"liked":false}` by `PUT` to set the state. Repeating it leaves the count unchanged for the same account or anonymous cookie. Keep the cookie returned by an anonymous write. Signing in can attach that like to your account.

Invalid input gives 400, a missing or wrong browser `Origin` gives 401, a refused write gives 403, a body over 64 KiB gives 413 and too many changes give 429.

| Field | Type | What it says |
| --- | --- | --- |
| `count` | integer | Total likes |
| `liked` | boolean | Whether you like it |
| `activity` | array or missing | [Recent likes](#recent-likes) if requested and allowed |

### Recent likes

Add `?activity=1` to `GET` or `"activity":true` to the `PUT` body. Only signed-in readers who open the artifact without a separate link get this list.

| Field | Type | What it says |
| --- | --- | --- |
| `activity[]` | object | Up to 100 likes, newest first |
| `activity[].id` | string | Like id |
| `activity[].name` | string or null | Name if visible |
| `activity[].createdAt` | integer | Unix milliseconds |
| `activity[].own` | boolean | Whether it is yours |

### The artifact of a notification

On a server with `notification-artifact`, a readable notification in `GET /api/v1/notifications` has `artifact` while you can open the artifact at its main address. It is missing for a discussion that you only reach through a separate link, and once your access ends.

| Field | Type | What it says |
| --- | --- | --- |
| `slug` | string | Address of the artifact. Its title is in `siteTitle` |
| `versionId` | string | Version to show. The one you open now if you may not read the version that was commented on, whose number is in `versionNumber` |
| `thumbnailVersion` | string or missing | Picture of the artifact, at `/api/thumbnails/<slug>?v=<thumbnailVersion>`. It can show a newer version. Missing while there is none |

### Open a notification

`GET /api/v1/notifications/<id>` says which comment a notification is about, and on which version to show it. Send the person's [web session](APP-SIGN-IN.md) as the cookie, or on a server with `token-notification-target` a token of the person. A notification of somebody else, or one whose discussion you can no longer open, gives 404. Asking does not mark it as read.

| Field | Type | What it says |
| --- | --- | --- |
| `slug` | string | Artifact with the discussion |
| `title` | string | Its title |
| `scope.siteId` | string | Its id |
| `scope.versionId` | string | Version to show. The current one if you may not read the version that was commented on |
| `scope.entry` | object | `{"kind":"main"}`, or `{"kind":"share","shareId":"…"}` for a discussion of a separate link |
| `filePath` | string | First file of that version |
| `packagePaths` | boolean | Whether the version was published as a package |
| `threadId` | string | Discussion |
| `messageId` | string | Comment in it |

### Use a private app

A sharing manager sends `{"email":"friend@example.org"}` to `POST /api/v1/artifacts/<slug>/app-access`.
The 201 answer contains `id`, `token` and a private `url` to send to the person. Repeating this returns the same pending invitation.
On `GET /api/v1/artifacts/<slug>/sharing?panel=1`, managers can see `appInvitations` with `id`, `email`, `joined` and, while pending,
`token` and `expiresAt` in milliseconds. A participant sees `appMember: true`.

An app invitation also opens at `/v/<token>`. On `GET /api/v1/shares/<token>`, `kind: "invitation"` includes
`title`, `inviter` (possibly null), `account`, `accountId` and `joined`. Only the invited account sees these details.
A server policy refusal returns `blocked`. Other decisions include `login`, `forbidden` and `gone`.
After consent, POST the displayed `{"accountId":"…"}` to `/api/v1/shares/<token>/join`. This is safe to retry.
Open `/s/<slug>` with the returned `slug` and the same account. The invitation token cannot authorize a read or write.

Send `DELETE /api/v1/artifacts/<slug>/app-access` with `{"inviteId":"…"}` as a manager or
`{"accountId":"…"}` to leave as that account. Both return `{"ok":true}`. See [Can use app](RBAC.md#can-use-app) for retention and permissions.

### Open a separate link

Anyone with the token from `/v/<token>` can call `GET /api/v1/shares/<token>`. Keep it private. Use `version` to request a particular version. The answer is 200 even when access is denied. A successful read can record a visit on each call.

| Field | Type | What it says |
| --- | --- | --- |
| `kind` | "read" or "login" or "forbidden" or "passcode" or "gone" | Open the artifact, sign in, use an invited account, unlock the link or stop because the link or version is unavailable |

### Read through a separate link

Only `kind: "read"` includes artifact details. Send the token as `X-Artifact-Share` on subsequent artifact requests.

| Field | Type | What it says |
| --- | --- | --- |
| `slug` | string | Artifact to open |
| `mode` | string | `view`, `comment` or `edit` |
| `title` | string | Artifact title |
| `artifactKind` | string | Artifact kind |
| `uses[]` | string | A capability the version declares, such as `db` |
| `description` | string or null | Description if available |
| `publicCard` | boolean | Whether a public link preview may show this version |
| `version.id` | string | Version the link opens |
| `status` | object | Version and lifecycle as in the [library](#show-a-persons-library) |

### Unlock a link

Anyone with the passcode can send `passcode` in an `application/json` object to `POST /api/v1/shares/<token>/unlock` or `POST /api/v1/artifacts/<slug>/main-sharing/unlock`. Keep the returned cookie private and send it on subsequent reads. Repeating the request checks the passcode again and issues a cookie on success.

An empty code gives 400, a wrong code 403, a missing link 404, a body over 4096 bytes 413 and too many attempts 429. A separate link rejects cross-site requests with 401. If no code is needed, a separate link gives 400 and the main link gives 404.

| Field | Type | What it says |
| --- | --- | --- |
| `ok` | boolean | True on success |
| `url` | string | Reader address |

## Manage folders and sign-ins

These addresses work on your own account. You can use a browser session for all of them. For changes, the browser must send an `Origin` header that matches the server.

- **Folders** also accept an ordinary personal token or an app token with `artifacts:write`.
- To **list, create or revoke tokens and to list or disconnect apps**, you can also use a personal token with [`sign-ins`](#give-a-token-extra-powers). An app token cannot manage sign-ins.

Success gives 200 unless stated otherwise. Times are milliseconds since the Unix epoch. See [errors](#errors-for-folders-and-sign-ins) below.

### Rename a folder or change its tags

Send `PATCH /api/v1/me/folders/<id>` with `{"name":"Trip maps"}`, `{"tags":["project:atlas","maps"]}` or both. What you leave out stays. The server trims the name, turns several spaces in a row into one and keeps the first 40 characters. Repeating the change succeeds. A blank or non-string name gives 400, and so does a body with neither. A folder you don't have gives 404.

`tags` replaces all tags of the folder, so `[]` removes them. They have the format and limits of an artifact's: at most 20, each up to 48 UTF-16 units, in lower case. An invalid tag gives 400, and nothing changes. Tags of a folder are only for its owner. A shared folder doesn't show them. Look for the feature `folder-tags` first, because an older server ignores `tags`.

| Field | Type | What it says |
| --- | --- | --- |
| `ok` | boolean | True when the server saved the change |
| `folder` | object | The folder as it is now, with `id`, `name`, `createdAt` and `tags`. Missing on an older server |

`GET /api/v1/me/folders?tag=maps` lists the folders that have the tag, with what is in them. Repeat `tag` for folders that have every one.

### Delete a folder

`DELETE /api/v1/me/folders/<id>` leaves its artifacts unfiled. A missing folder gives 404, including on a second delete. If sharing is on for the folder, you get 409. Review its sharing first.

| Field | Type | What it says |
| --- | --- | --- |
| `deleted` | boolean | True when the server deleted the folder |
| `id` | string | Which folder it deleted |

### Import folders

To file `paris` in Maps, send `POST /api/v1/me/folders/import` with `{"folders":[{"id":"a","name":"Maps"}],"assign":{"paris":"a"}}`. The ids in the file connect slugs to folders. The server chooses its own ids and creation times.

- The server takes the first 50 distinct, nonblank string ids. A missing or blank name becomes `Untitled folder`.
- Names match without regard to case. The server creates new folders until you have 50. A repeat matches the ones it made.
- A folder can have `tags`, as in the answer. The server gives them to a folder that it creates, and leaves out invalid ones. A folder you already have keeps its own.
- The server tries the first 500 assignments with a nonempty slug and an id from those folders. It skips artifacts you cannot open, ones already filed and destinations that are shared or could not be created. Each change is saved separately. You can repeat an interrupted import.

The answer includes all your folders and assignments. The counts cover just this request.

| Field | Type | What it says |
| --- | --- | --- |
| `folders[]` | object | One of your folders |
| `folders[].id` | string | Its id on this server |
| `folders[].name` | string | Its name |
| `folders[].createdAt` | integer | When the server created it |
| `folders[].tags` | array | Its tags |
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
| `tokens[].access` | string | `full`, or `read` for a token that can only read |
| `tokens[].scopes[]` | string | One extra power. The list is empty for an ordinary token |
| `tokens[].expiresAt` | integer or null | When it expires, or null for no expiry |

### Create a personal token

Send `POST /api/v1/me/tokens` with `{"name":"Reader","access":"read"}`. `name` has 1 to 80 characters. `access` is `full` if you leave it out. Success gives 201, and the secret is in no later answer. You can have 100 active tokens.

The new token has no extra powers. Made in a browser, it has no end date. Made with a token that has `sign-ins`, it ends when that token does. Ending the first token does not end those it made: list them and end each one. Servers up to 0.6.6 refuse a token here with 401.

| Field | Type | What it says |
| --- | --- | --- |
| `token` | string | The secret. Keep it in private settings |
| `id` | string | The id to revoke |
| `access` | string | `full` or `read` |
| `expiresAt` | integer or null | When it expires, or null for no expiry |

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

You get 401 without a valid sign-in, with the wrong kind of credential or without the right browser origin for a change. A missing scope gives 403 with `insufficient_scope`. Folder changes can give 429 if you send too many requests. The [account header](#say-which-account-a-request-is-for) has its own checks.

| Field | Type | What it says |
| --- | --- | --- |
| `error` | string | What went wrong |
| `code` | string or missing | The reason, such as `insufficient_scope` or `token_expired` |
| `scope` | string or missing | The scope missing on a 403 |

## Manage sharing

Use a browser session or personal token. An app token needs `artifacts:read` or `artifacts:write` to read and `artifacts:write` to make or preview a change. For changes and previews, a browser must send an `Origin` that matches the server.

- Under `/api/v1/me/sharing/` you must sign in. These are your settings and folders.
- Under `/api/v1/artifacts/<slug>/` the owner, artifact administrators and assigned editors normally have the permissions below. An edit link alone gives none of these powers. See also [artifacts made without an account](RBAC.md#artifacts-made-without-an-account) and [administrator access](#administer-a-server).
- A guest account can keep only a private main link. It can invite named people through a separate `people` link. It cannot join a workspace or give or receive roles. The owner's limits apply whoever changes the link.

Success gives 200. Times are milliseconds since the Unix epoch. See [sharing errors](#sharing-errors).

### Sharing policy

Each `policy`, `tenantPolicy`, `before` and `after` below has these fields.

| Field | Type | What it says |
| --- | --- | --- |
| `audience` | string | `private` gives no access through the link. `tenant` admits workspace members and `login` admits signed-in users, both excluding guests. `anyone` admits anyone with the link. `public` also lists it in Discover. `passcode` asks for a code and is only for one artifact |
| `comments` | boolean | Whether comments are on for the main link. [Comment settings](#choose-who-may-comment) can limit who may post |

### Set workspace sharing defaults

`GET /api/v1/workspaces/<workspaceId>/sharing-defaults` shows the starting policy for new artifacts. `PUT` takes a [sharing policy](#sharing-policy) directly, for example `{"audience":"tenant","comments":false}`. Passcodes and null give 400. A repeat saves the policy again and records another change. Personal defaults still take precedence.

Sign in as a workspace administrator (personal token scope `workspaces`) or server administrator (`admin`). App tokens and the operator token are refused. A browser change needs the server's `Origin`. Expect 401 without a sign-in, 403 without the role, scope or correct origin, and 404 for an unknown workspace you may look up.

| Field | Type | What it says |
| --- | --- | --- |
| `policy` | object | Effective [sharing policy](#sharing-policy) |
| `inherited` | boolean | True while the workspace follows the server default |

### Where sharing comes from

Both the current main link and the choice it could follow have these fields.

| Field | Type | What it says |
| --- | --- | --- |
| `policy` | object | The [sharing policy](#sharing-policy) |
| `source` | string | `manual` for a choice on this artifact, `folder` for a shared folder, `all` for the shared collection or `default` for the publishing default |
| `sourceId` | string or null | Id of the sharing rule for a folder or collection, otherwise null. A folder has its own separate `folderId` |
| `sourceName` | string or null | Folder name, otherwise null |

### Main link state

The main link, each summary entry and each batch item give [where sharing comes from](#where-sharing-comes-from) plus these fields.

| Field | Type | What it says |
| --- | --- | --- |
| `revision` | integer | Version of this artifact's sharing settings. Send it as `expectedRevision` to guard a change |

### Manage the main link

`GET` and `PUT main-sharing` require `site.sharing.manage`. Both give the [main link state](#main-link-state) and the field below. Keep the code private.

| Field | Type | What it says |
| --- | --- | --- |
| `passcode` | string or null | The saved code, or null without one |

For `PUT`, send one `action` and the last `revision` as `expectedRevision`. Without this optional check you can overwrite a newer choice.

- `custom` sets a `policy` by hand. For example, `{"action":"custom","policy":{"audience":"anyone","comments":false},"expectedRevision":3}`.
- `follow` uses the owner's shared folder first, then their shared collection, then their publishing default. It needs an account owner. On servers with `sharing-confirmation`, also send `expectedFollow` with just `policy`, `source` and `sourceId` from `follow`. The choice can change independently of `revision`.
- `reset-passcode` replaces the code and ends access through the old one. It gives 409 if the link does not use a code.
- `stop` also requires `site.admins.manage`, normally held by the owner. It makes the link private, turns off comments, revokes separate links and removes roles given on the artifact.

A stale `expectedRevision` or `expectedFollow` gives 409. Read again before retrying.

### Read the main link

`GET main-sharing` also gives these fields.

| Field | Type | What it says |
| --- | --- | --- |
| `follow` | object or null | [Where sharing would come from](#where-sharing-comes-from) after `follow`, or null without an account owner |
| `organization` | object | The artifact's workspace |
| `organization.name` | string | Workspace name |
| `organization.canSelect` | boolean | Whether you can choose the workspace audience |
| `viewerAccess` | object | What signed-in readers admitted by the main link may do |
| `viewerAccess.choice` | string | The artifact's choice of `view`, `edit` or `inherit` |
| `viewerAccess.inherited` | string | What `inherit` gives, `view` or `edit` |
| `viewerAccess.effective` | string | What applies now, `view` or `edit` |
| `viewerAccess.source` | string | Which choice applies, `artifact`, `organization` or `installation` |
| `links` | integer | Live separate links |
| `members` | integer | Roles given directly on this artifact |
| `canStop` | boolean | Whether you can stop all sharing |

### Choose who may comment

`GET` and `PATCH comment-settings` require access to the artifact and `comment.aggregate`. A change also needs a signed-in account that can write to the discussion. Send only `{"mainPolicy":"members"}` or another choice below. This sets sharing by hand, so the artifact stops following a folder or collection. Query parameters give 400. A body over 64 KiB gives 413.

| Field | Type | What it says |
| --- | --- | --- |
| `mainPolicy` | "off" or "login" or "members" | Comments off, signed-in readers or members with comment access. For guests, `login` works like `members` |
| `readerAccess` | boolean | Whether all readers may see the discussion unless `mainPolicy` is `members` |

### Invite someone to a separate link

Use `POST` and `DELETE shares/<shareId>/grants` with `site.sharing.manage`. Invitations give access through a live `people` link. Repeating an invitation to the same account or pending address leaves it in place.

Send `{"userId":"…"}` or `{"email":"reader@example.org"}` in the `POST` body. An id wins if you give both. An unknown id gives 404 with `user_not_found`. A revoked link gives 409 with `share_revoked`; servers up to 0.3.9 answer 200, although the invitation opens nothing. Use a valid email of at most 254 characters. The server trims it and matches without regard to case.

| Field | Type | What it says |
| --- | --- | --- |
| `status` | "linked" or "pending" | The invitation names an account or waits for someone to sign in with that verified address |
| `grant` | object | The [invited person](#invited-person) |
| `code` | string or missing | `pending_email` when waiting |
| `message` | string or missing | Why the invitation is pending |

### Remove an invitation

Send `DELETE shares/<shareId>/grants?userId=…` or use `?email=…`. This removes matching invitations by both account and verified address. It succeeds even if none match. A change to the list advances the separate link's `revision`. Both methods give 400 without a target and 404 for a link outside this artifact.

| Field | Type | What it says |
| --- | --- | --- |
| `ok` | boolean | True on success |
| `grants[]` | object | One remaining [invited person](#invited-person) |
| `grants[].grantedAt` | integer | When they were invited |

### Invited person

| Field | Type | What it says |
| --- | --- | --- |
| `userId` | string or null | Account id, or null for an invitation by address alone |
| `email` | string or null | Invited address or verified account email, if available |
| `displayName` | string or null | Account name, if available |
| `pending` | boolean | True when the invitation names only an email address |

### List visits

`GET views` requires `site.audit.read`. It lists the newest visits first. Use `?limit=50` to change the list size. The default is 200 and the maximum is 500. The summary ignores this limit. It leaves out the owner and accounts directly assigned as editors or administrators.

| Field | Type | What it says |
| --- | --- | --- |
| `views[]` | object | One recorded visit |
| `views[].viewedAt` | integer | When it was opened |
| `views[].shareId` | string or null | Separate link id, or null for a direct visit |
| `views[].userId` | string or null | Signed-in account id, if any |
| `views[].displayName` | string or null | Account name, if known |
| `views[].email` | string or null | Verified email, if known |
| `summary` | object | Visits by the audience |
| `summary.windowMs` | integer | Length of the counting period in milliseconds, seven days |
| `summary.opens` | integer | Visits in that period |
| `summary.uniqueViewers` | integer | Distinct readers in that period, by account, browser or IP address |
| `summary.lastViewedAt` | integer or null | Latest recorded audience visit even outside that period, or null if none |

### List workspaces for sharing

`GET /api/v1/me/sharing/preferences` without a workspace lists your choices.

| Field | Type | What it says |
| --- | --- | --- |
| `defaultTenant` | object or null | Your publishing workspace, even if disabled, or null if none is available |
| `defaultTenant.id` | string | Workspace id |
| `defaultTenant.name` | string | Workspace name |
| `defaultTenant.disabledAt` | integer or null | When disabled, or null while active |
| `tenants[]` | object | An active workspace you belong to |
| `tenants[].id` | string | Id to send as `tenantId` |
| `tenants[].name` | string | Workspace name |

### Choose a sharing default

`GET /api/v1/me/sharing/preferences?tenantId=…` reads your choice for new artifacts. To set it, `PUT` to the same address without the query and send `{"tenantId":"…","policy":{"audience":"private","comments":true}}`. Use `"policy":null` to clear it. Add the last `revision` as `expectedRevision` to guard the change: if the default is another one by now, the answer is 409 and nothing is saved. Both give 404 outside your active workspaces. This leaves existing links alone.

| Field | Type | What it says |
| --- | --- | --- |
| `policy` | object | The [sharing policy](#sharing-policy) your new artifacts start with |
| `tenantPolicy` | object | Workspace policy, or the server default if the workspace has none |
| `inherited` | boolean | True when you have no choice of your own |
| `configured` | boolean | Whether you, the workspace or the server set a default |
| `revision` | string | Names this answer. It changes with `policy`, `tenantPolicy` and `inherited` |

### Summarize sharing

`GET /api/v1/me/sharing/summary?slug=paris&slug=rome` takes the first 100 distinct `slug` values. It skips deleted artifacts and ones you do not own. Omit the slugs to ask just about folders and the whole collection.

| Field | Type | What it says |
| --- | --- | --- |
| `states` | object | Results by slug |
| `states.<slug>` | object | This artifact's [main link state](#main-link-state) |
| `sharedFolders[]` | string | Id of a folder you share |
| `allShared` | boolean | Whether sharing is on for your entire collection |

### Read folder or collection sharing

`GET /api/v1/me/sharing/scopes?folderId=…` reads one of your folders. Omit `folderId` for your whole collection. Only your own artifacts in active workspaces you still belong to can follow the rule. Deleted artifacts and those taken down are left out.

| Field | Type | What it says |
| --- | --- | --- |
| `folderId` | string or null | Folder id, or null for the whole collection |
| `name` | string | Folder or collection name |
| `enabled` | boolean | Whether sharing is on |
| `revision` | integer | Version of this rule, separate from each main link's revision |
| `url` | string or null | Path `/c/<token>` to share, or null while off |
| `policy` | object | Saved [sharing policy](#sharing-policy) or a suggested starting choice |
| `canSelectOrganization` | boolean | Whether you can choose the workspace audience |
| `eligible` | integer | Artifacts that can follow this rule |
| `following` | integer | How many of those follow it now |
| `custom` | integer | How many have a choice made by hand |
| `folders` | integer | How many follow a folder |
| `excluded` | integer | Other artifacts filed here, or zero for the whole collection |

### Preview and confirm changes

`POST` to `scopes`, `move` and `batch` under `/api/v1/me/sharing/` works in two steps. First send the change without `confirmation`. Review the preview. Then send the same body with the returned `confirmation` string added. Only this second request saves changes. A stale confirmation gives 409. Get a new preview and review it before trying again.

A preview can succeed even if the server later refuses to save, for example when a guest would open a main link. The second answer still describes the preview, with `applied: true` and the results. Read again for the new settings and revisions.

### Change folder or collection sharing

Send `POST /api/v1/me/sharing/scopes` with `{"folderId":"…","enabled":true,"policy":{"audience":"anyone","comments":true}}`. Use `null` for the whole collection. You can omit `policy` to keep a saved choice. Give it explicitly the first time.

Turning sharing on can replace choices made by hand. New artifacts also follow the rule. A shared folder takes priority over the whole collection. Later changes affect only followers. Turning sharing off retires the address. Followers return to the next rule, which can still let people in.

Add `"deleteFolder":true` with `"enabled":false` to delete the folder and unfile its artifacts. You cannot delete the whole collection this way.

Both answers include the [folder preview](#preview-a-folder-change-or-move) and these fields. Compare `scope.enabled` and `scope.revision` with the settings you read. If either changed, read again before confirming.

| Field | Type | What it says |
| --- | --- | --- |
| `scope` | object | The rule before this change |
| `scope.enabled` | boolean | Whether it was on |
| `scope.revision` | integer | Which revision the preview used |
| `requiresConfirmation` | boolean | Whether to ask the person before saving. Even when false, send `confirmation` to save |

### Preview a folder change or move

For a move, send `POST /api/v1/me/sharing/move` with `{"slugs":["paris","rome"],"folderId":"…"}`. Give 1 to 100 distinct slugs. Use `null` to unfile. You can file other people's artifacts if you can read them. Only your own links can change, when entering or leaving a shared folder. You need `site.sharing.manage` on your own artifacts to move them or change their links through a folder or collection.

| Field | Type | What it says |
| --- | --- | --- |
| `confirmation` | string | Value to [send back to save](#preview-and-confirm-changes) |
| `items[]` | object | One artifact whose sharing rule will be set |
| `items[].slug` | string | Artifact name in the address |
| `items[].title` | string | Artifact title |
| `items[].tenantName` | string | Workspace name |
| `items[].before` | object | Current [sharing policy](#sharing-policy) |
| `items[].after` | object | Proposed policy |
| `items[].source` | string | [Where sharing will come from](#where-sharing-comes-from) |
| `items[].sourceName` | string or null | Name of the folder it will follow, otherwise null |
| `items[].changed` | boolean | Whether the policy itself changes |
| `unchanged` | integer | Eligible artifacts outside `items` |
| `excluded` | integer | Artifacts outside the rule, including those owned by others |
| `applied` | boolean or missing | True after saving |

### Change several main links

Send `POST /api/v1/me/sharing/batch` with `{"slugs":["paris","rome"],"changes":{"audience":"anyone","comments":false}}`. Give 1 to 12 distinct slugs of up to 200 characters each. Each artifact needs an account owner and you need `site.sharing.manage` on each.

In `changes`, omit what you want to keep. Choose `private`, `tenant`, `login` or `anyone` for `audience`. Only with `anyone` can you add `listInDiscover`, a boolean. If omitted, a listed artifact stays listed when you choose `anyone`. The batch succeeds or fails as a whole. Only changed links switch to `manual`. [Preview and confirm](#preview-and-confirm-changes) as above.

| Field | Type | What it says |
| --- | --- | --- |
| `snapshot` | string | Send as `expectedSnapshot` to preview another choice against the same starting state. A mismatch gives 409 |
| `confirmation` | string | Value to send back to apply this choice |
| `canSelectOrganization` | boolean | Whether you can choose `tenant` for the whole selection |
| `items[]` | object | One selected artifact, including its [main link state](#main-link-state) before the change |
| `items[].slug` | string | Artifact name in the address |
| `items[].title` | string | Artifact title |
| `items[].after` | object | Proposed [sharing policy](#sharing-policy) |
| `items[].changed` | boolean | Whether that policy differs from `policy` |
| `applied` | boolean or missing | True after saving |
| `updated` | integer | Links changed |
| `unchanged` | integer | Links left alone |

Both counts are zero in the preview.

### Open a collection address

Anyone can call `GET /api/v1/collections/<token>` with the token from `/c/<token>`. The address itself grants no access. Sign in to include artifacts your account can open.

| Field | Type | What it says |
| --- | --- | --- |
| `state` | "ready" or "login" or "empty" or "unavailable" | `ready` has visible items. With none visible, visitors get `login` and signed-in readers get `empty`. An unknown or inactive address gives `unavailable` |
| `items` | array | Empty unless ready |

### Read a shared collection

Only `ready` includes the name, owner and folders. A shared folder has no subfolders. The whole collection lists only folders with visible items.

| Field | Type | What it says |
| --- | --- | --- |
| `name` | string | Folder or collection name |
| `owner` | string or null | Owner's name if available. Outside their workspaces you see only their public name |
| `folders[]` | object | One visible folder |
| `folders[].id` | string | Folder id |
| `folders[].name` | string | Folder name |
| `folders[].count` | integer | Visible items in it |
| `items[]` | object | One artifact you can open |
| `items[].slug` | string | Artifact name in the address |
| `items[].title` | string | Title you can see |
| `items[].folderId` | string or null | Id in `folders`, otherwise null |
| `items[].tenantName` | string | Workspace name |
| `items[].updatedAt` | integer | When the artifact last changed |
| `items[].comments` | boolean | Whether comments are on for the main link |

### Sharing errors

Invalid input gives 400. You get 401 when a sign-in is required. You can get 403 for a missing permission, a missing scope or a guest restriction. A wrong browser origin gives 403 under `/me/sharing/` and 401 for artifact changes. Missing or hidden resources give 404. A conflict gives 409. Comment changes and administrator requests can give 429 for too many requests. The [account header](#say-which-account-a-request-is-for) has its own checks.

| Field | Type | What it says |
| --- | --- | --- |
| `error` | string | What went wrong |
| `code` | string or missing | Reason such as `user_not_found` or `insufficient_scope` |
| `scope` | string or missing | The scope at issue on a 403 |
| `issues` | array or missing | Details of invalid fields, when available |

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
- `GET /api/site-previews/open/<link>`
- `GET /api/site-previews/<session>/<path>`
- `GET /api/slack/card/<slug>`
- `POST /api/slack/events`
- `GET, POST /api/thumbnail-render/<slug>`
- `GET /api/thumbnails/<slug>`
- `GET /api/icons/<slug>`
- `GET /v1/access/auth/oauth/callback`
- `/mcp`, `/oauth/…` and `/.well-known/…`

## Internal addresses

Only the web app uses these. They can change in any release. If you need one, [open an issue](https://github.com/puroman/reslope/issues) and we can make it public.

- `POST /api/v1/artifacts/<slug>/data/runtime/publish`
- `POST /api/v1/artifacts/<slug>/permissions`
- `POST /api/v1/auth/logout`

Retired, always answered with 410:

- `POST /api/v1/artifacts/<slug>/claim`
- `DELETE /api/v1/artifacts/<slug>/ownership`
