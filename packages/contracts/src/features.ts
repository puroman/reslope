import type { PublicInstance } from "./instance";

/**
 * What this server can do beyond 0.3.0, by name. `GET /api/v1/instance` lists the names, and an app asks for one
 * before it offers what needs it. Each line says what a client may rely on. Add a name together with a new address
 * that an app calls or a new ability it has to know about. Within v1 never remove a name or change its meaning. docs/API.md has the same table.
 */
export const serverFeatures = {
  "admin-download": "`GET /api/v1/admin/artifacts/<slug>/download` gives an administrator any artifact for a recorded reason, also with a personal token that has the scope `artifacts`",
  "admin-sharing": "At `sharing`, `main-sharing`, `shares` and `bindings` under `/api/v1/admin/artifacts/<slug>/` an administrator sees and changes who can open any artifact, for a recorded reason. A personal token needs the scope `artifacts`",
  "admin-versions": "`GET /api/v1/admin/artifacts/<slug>/versions` lists the versions of any artifact for an administrator of the server, for a recorded reason. A personal token needs the scope `artifacts`",
  "app-session": "`POST /api/v1/auth/app-session` opens a web session for the built-in client `reslope-app`, which signs in through the browser and returns to `127.0.0.1` or `[::1]`",
  "app-sign-in-phone": "Sign-in for `reslope-app` may also return to exactly `dev.reslope.app:/signed-in`",
  "artifact-icons": "An artifact in `GET /api/v1/feed` whose `reslope.json` names an icon has `iconVersion`, and `GET /api/icons/<slug>?v=<iconVersion>` gives the picture as a PNG",
  "artifact-launch": "`GET /api/v1/artifacts/<slug>/launch` identifies a shortcut for the current account. Opening it checks access again",
  "collection-entries": "With `entries=collections`, `GET /api/v1/feed` pages personal collections, including empty ones, with up to three visible previews each",
  "comments-overview": "`GET /api/v1/artifacts/<slug>/comments/overview` gives the totals of the open threads, and where the 300 most recently updated ones are. `versionId` is required",
  "comments-unique-quote": "With `uniqueQuote: true`, `POST /api/v1/artifacts/<slug>/comments` starts a thread only if the web page has the words in `anchor.quote.exact` exactly once. Otherwise it answers 422 with `quote_not_found` or `quote_not_unique`",
  "connector-tokens": "A personal token with the scope `connectors` stores keys for the Live connectors of its person's own artifacts, approves them and starts connections to Google Docs and Linear",
  "exact-account": "`PUT /api/v1/tenants/<tenantId>/members` and `POST /api/v1/admin/artifacts/<slug>/owner` take `userId` beside `email`, and refuse if that account has not verified the address",
  "expected-access": "With `expected_access=<workspace id>:<audience>` in the address, `POST /api/v1/artifacts` and `POST /api/v1/uploads/<versionId>/commit` publish a new artifact only if it goes to that workspace and opens to that audience. For a new version, there and at `POST /api/v1/artifacts/<slug>/versions`, `expected_access=<audience>` names who can open the artifact now. It excludes `visibility`. Otherwise they answer 409 with `access_changed`, and a package that already waits in the background fails with it",
  "expected-account": "A request to `/api/v1` with the header `Reslope-Account: <account id>` is served for that account or refused",
  "folder-tags": "A folder has `tags`, which only its owner sees. `PATCH /api/v1/me/folders/<id>` takes `tags`, `GET /api/v1/me/folders?tag=<tag>` finds the folders that have them, and `GET /api/v1/tags` counts them in `folders`. A server without this name ignores `tags`",
  "library-search": "With `entries=search` and `q`, `GET /api/v1/feed` searches artifacts, collections and templates in one ordered list",
  "mixed-feed": "With `entries=mixed`, `GET /api/v1/feed` pages and counts artifacts and collections together and returns up to three visible previews per collection",
  "new-names": "Answers have new names beside the old ones, such as `artifacts` beside `sites` and `workspaceId` beside `tenantId`, and requests take either. `/api/v1/workspaces` serves what `/api/v1/tenants` does. A server without this name only has the old ones",
  "notification-artifact": "A notification in `GET /api/v1/notifications` whose artifact the person can open has `artifact`, with its slug, version and picture",
  "preview-address": "`GET /api/v1/artifacts/<slug>/preview-address` gives an address that shows one version without cookies, for a web view in an app",
  "preview-frame": "In a frame on your app's own page, an HTML page at a `preview-address` answers `artifact:top-space` with `artifact:top-stays`, and goes on under the address in `artifact:preview-address` without a reload. Your page must have the server's public origin. A server without a fixed public address ignores both messages",
  "publication-file": "`POST /api/v1/publications` also takes `multipart/form-data`: the JSON in the field `publication` and one file, as it is, in the field `file`",
  "sharing-confirmation": "`GET /api/v1/artifacts/<slug>/sharing` names the `revision` of the main link, and `PUT` with `expectedRevision` is refused if it is out of date",
  "start-private": "With `start=private` in the address, `POST /api/v1/artifacts` and `POST /api/v1/uploads/<versionId>/commit` publish a new artifact that nobody else can open until its owner changes that, whatever the default for new artifacts is. Its owner has to be signed in. It excludes `visibility` and `expected_access`. Those requests, another value and a new version answer 400, unless a 401 or 409 comes first. A commit of an upload that was already submitted answers 409 if the server cannot confirm that it starts private. A server without this name ignores it",
  "template-address": "`GET /api/v1/templates/<id>` without `x-artifact-tenant` finds a saved template in any workspace of the person, and names the workspace in `workspaceId`",
  "template-library": "`/api/v1/templates` supports task search, inspection, private copies and saving personal or workspace templates",
  "template-records": "A saved template in `/api/v1/templates` has `sourceSlug`, `authorName` and `versionCreatedAt` of its version, and `thumbnailVersion` once there is a picture of it",
  "token-approvals": "A personal token with the scope `sign-ins` can approve a device at `POST /api/v1/device/approve` and an app at `POST /oauth/decision`. It hands on only scopes that it has, and nothing that outlives it",
  "token-notification-target": "`GET /api/v1/notifications/<id>` also accepts a token of the person",
  "token-notifications": "`GET` and `POST /api/v1/notifications` also accept a token of the person",
  "token-read": "A personal token can be made that only reads: with `access: \"read\"` in `POST /api/v1/me/tokens`, or with `scopes: [\"read\"]` in `POST /api/v1/device/start`. The answer, the list and `GET /api/v1/auth/me` name the `access`. A server without this name can ignore `access` and make a token with full access",
  "token-scopes": "`scopes` in `POST /api/v1/device/start` asks for a personal token with extra powers: `sign-ins`, `workspaces` or `admin`",
  "token-sign-out": "`DELETE /api/v1/me/tokens/current` ends the personal token that the request carries",
  "upload-cancel": "`DELETE /api/v1/uploads/<versionId>` gives up an open upload",
  "upload-list": "`GET /api/v1/uploads` lists your open uploads. The list and each upload show the target and progress. `GET /api/v1/operations/<key>` identifies the upload holding the key",
  "workspace-admin-sharing": "The addresses of `admin-sharing` also serve an administrator of a workspace, for the artifacts in it, with a personal token that has the scope `artifacts`. The download does not",
  "workspace-artifacts": "`GET /api/v1/tenants/<tenantId>/artifacts` finds any artifact in a workspace for its administrator, by title or slug. A personal token needs the scope `workspaces`",
} as const;

/** Names the account a request is for. The answer repeats it. */
export const ACCOUNT_HEADER = "Reslope-Account";
/** In that header: the request is for a visitor, and is refused once somebody is signed in. An account id never looks like this. */
export const VISITOR = "visitor";

export type ServerFeature = keyof typeof serverFeatures;

/** The names as the server sends them. */
export const featureNames = Object.keys(serverFeatures).sort();

/** The entries of a list that look as they should, or nothing if a server sent no list. */
function entries(value: unknown, pattern: RegExp) {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string" && pattern.test(entry)) : undefined;
}

/** What a server says about itself. An app shows the release to people, so a sentence must not pass as one. */
export function serverVersion(data: { apiVersions?: unknown; release?: unknown; features?: unknown }): Pick<PublicInstance, "apiVersions" | "release" | "features"> {
  const apiVersions = entries(data.apiVersions, /^\d{1,4}$/);
  const features = entries(data.features, /^(?=.{1,64}$)[a-z\d]+(?:-[a-z\d]+)*$/);
  return {
    ...(apiVersions && { apiVersions }),
    ...(typeof data.release === "string" && /^\d{1,5}(?:\.\d{1,5}){2}(?:-[a-z]{1,10}(?:\.\d{1,5})?)?$/.test(data.release) && { release: data.release }),
    ...(features && { features }),
  };
}
