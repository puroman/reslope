# Artifact runtime

What a published HTML page can do besides showing itself: read and write shared data, know who is
looking, open the comment box, offer a file, publish its next version or refresh live data.

## Where a page runs

Uploaded HTML runs in a sandboxed frame without access to the app, its cookies or other artifacts. The
page around it, the reader, passes on its requests, and the server checks every one of them. A page
cannot choose another artifact, version or account.

- `localStorage` and `sessionStorage` work but are empty after a reload. Use [`db`](#data) to keep
  something.
- A page without a doctype and `<html>` gets both, plus a character set and a viewport. The stored file
  does not change.
- The root element gets `data-theme="light"` or `"dark"` and follows the reader, or the system's setting in
  a phone app, unless the page sets the attribute itself.

## Ask for a capability

```js
const db = await window.reslope.use("db");
if (!db) showStaticVersion();
```

`use` returns the capability, or `null` if it is not declared, not allowed for this visitor or not
available here. Always handle `null`. Pages also run where nothing answers, such as in a downloaded copy.
There `window.reslope` itself is missing. `window.claude.use` is the same function, for pages written for
Claude.

Declare capabilities when you publish, with the `capabilities` field, `--capabilities <file>` or a [`reslope.json`](RESLOPE-JSON.md) in the folder. A capability
works only if the version being shown and the current version both declare it.

| Name | Declare | Gives |
| --- | --- | --- |
| [`db`](#data) | `"db": {}` | Shared data |
| [`user`](#people) | Nothing for roles, `"user": {}` for more | Who is looking |
| [`permissions`](#permissions) | Nothing | What is available |
| [`comments`](#comments) | `"comments": {}` | Open the comment box |
| [`alerts`](#app-alerts) | `"alerts": true` | Schedule a timer, group alert or reminder for this reader |
| [`downloads`](#downloads) | `"downloads": true` | Offer a generated file |
| [`artifact`, `self`](#self-publishing) | `"artifact": {}` or `"self": {}` | Publish the next version |
| [`connectors`](#connectors) | See [live artifacts](LIVE-ARTIFACTS.md) | Refresh live data |

Other names, such as `assets`, `room`, `sample`, `files` and `mcp`, return `null`.

| Where | What works |
| --- | --- |
| Main link, share link | Everything the visitor may do |
| Feed picture | Reading data at the `view` level, without an identity |
| Raw preview, downloaded file, another site | `null` |

## Data

`db` follows the rules in [Artifact data](ARTIFACT-DATA.md).

```js
const votes = db.collection("votes");
const stop = votes.where("option", "==", "tea").limit(50).onSnapshot(
  snapshot => render(snapshot.docs.map(doc => doc.data())),
  error => showError(error.code),
);
await db.doc("votes/" + myId).set({ option: "tea" });
```

- A document reference has `get`, `onSnapshot`, `set`, `update`, `delete` and `acquire({ttlMs, data})`.
- A collection has `get`, `onSnapshot`, `where`, `orderBy`, `limit` and `add`, which picks a random ID.
- A document snapshot has `id`, `exists`, `version`, `data()` and `metadata`. A query snapshot has `docs`, `size`,
  `empty`, `metadata` and `docChanges()`.
- `onSnapshot` calls you now and after every change, and returns a function that stops it. A page can have
  64 of them.
- Your own change shows at once, with `metadata.hasPendingWrites`. It disappears again if the server
  refuses it. A batch appears or rolls back as one change in each subscription.
- Failed calls reject with a `code`, such as `not_granted`, `invalid_argument`, `quota_exceeded`,
  `resource_exhausted` or `unavailable`. An invalid path throws a `TypeError`.

### Review a personal summary

With [`db.sharing`](ARTIFACT-DATA.md#personal-records-and-summaries), save the private record first.
On a user action in the web reader, call `await db.requestShare(privatePath)`. Reslope shows the
destination and exact fields for review. For an existing summary it offers withdrawal. The page
cannot approve a share or supply its contents. The result is `true` for confirmed sharing and `false`
for cancellation, withdrawal or an unavailable control. Read the summary again to establish visibility.
If the connection fails, keep the last confirmed status and offer a retry. **More → My data** works
independently of the page.

### Save related changes together

Use one batch to publish a draft and remove it from the drafts list. Choose a unique operation key
when the person starts the save. Keep the key and the original writes together until the save is confirmed.

```js
const draft = await db.doc("drafts/one").get();
if (draft.exists && !draft.metadata.hasPendingWrites) {
  const writes = [
    { action: "set", path: "posts/one", data: draft.data() },
    { action: "delete", path: "drafts/one", if_version: draft.version },
  ];
  const operationKey = crypto.randomUUID();
  const save = () => db.batch(writes, { operationKey });
  await save(); // Call save() again if the response is lost.
}
```

- A batch accepts 1–50 `set`, `update` or `delete` operations within 1 MiB. Every path must allow the
  write. If any check fails, nothing changes.
- For an existing document, pass its last confirmed `version` (also available as `metadata.version`) as
  `if_version`. A batch `set` without it can only create a new document. A missing document has no version.
- Single writes take the same options in `doc.set(data, options)`, `doc.update(data, options)` and
  `doc.delete(options)`. For example, use `doc.update({ done: true }, { if_version: saved.version })`.
  Single writes without a version still use the last write. On `conflict`, keep the edit, reread the
  document and reconcile the two versions before making a new request.
- The optional `operationKey` takes 1–128 letters (A–Z, a–z), digits or `_ . : -`. After a lost response,
  resend the same writes and key within 24 hours. A key belongs to one person and artifact. Reusing it
  with changed writes fails.

### Resume work on this device

In the web reader, a signed-in writer on the app’s regular address or authenticated shortcut
can keep a JSON draft and queue a batch. Save the stable record ID and operation key as soon as
the person starts. Checkpoint each step, including absolute deadlines for timers.

```js
const draft = await db.local.getDraft("session") ?? {
  id: crypto.randomUUID(), key: crypto.randomUUID(), completed: 0,
};
draft.completed += 1;
draft.restUntil = Date.now() + 60000;
await db.local.saveDraft("session", draft);
```

To finish, call `db.batch(writes, { operationKey: draft.key })`. The reader stores the batch in
IndexedDB before sending it. A successful call confirms the server save. On `pending`, keep the
draft and tell the person that the change is saved on this device. A removal can still be visible
to other people. The reader retries on reconnect, when the page becomes visible and when the app
reopens. Each attempt checks the account, current app version and write permission and sends the
original key, paths, values and version conditions. Single writes and unkeyed batches stay online only.

- `await db.local.status(key)` returns `"pending"`, `"blocked"`, `"conflict"`, `"synced"` or
  `null` for an unknown key. A confirmed receipt is kept for up to 24 hours from the first attempt.
  Call `await db.local.clearDraft("session")` after confirmation. If the receipt expired, check
  the record by ID before offering a new save.
- `await db.local.retry(key)` requests another attempt and returns the status. A blocked save
  requires an explicit retry with write access. Never generate a second ID to retry a save.
- A changed app version, a failed version check or an uncertain attempt past the 24-hour retry
  window keeps the local change for review. Get the original batch with
  `await db.local.getPending(key)`, compare it with current records and let the person reconcile.
  Use a new key and fresh version checks for a changed batch. After reconciliation,
  `await db.local.resolve(key)` removes only the conflicted local copy. The reader also offers
  a JSON download of conflicting edits.

Draft names follow the operation key format. Each draft must fit the document limits. Each
account and artifact has space for 16 named drafts and 512 operations including recent receipts,
with 4 MiB of draft and pending data combined. Handle storage failures before reporting a local
save. Drafts are local to the browser profile and available to subsequent versions of this app.
Clearing site data or browser eviction can remove them. Share links, historical previews and
visitors have no draft access.

For a [protected web shortcut](../apps/web/README.md#open-a-single-file-app-offline), a person can
opt into an encrypted single-file copy and a separate encrypted set of drafts and batches.
The service worker carries only the generic reader. The browser uses WebCrypto with PBKDF2
and AES-GCM to seal the copy and edits in IndexedDB. It keeps no passphrase, reusable server
grant or live database snapshot in the copy. Unlocking checks the shortcut address and local
account-change marker. A server refusal disables the copy for offline launches.

When `db.local.offline` is true, use drafts and keyed batches. Skip live reads, subscriptions,
alerts and sharing. Only the previously granted app-specific user ID is available. At setup
the reader can recheck up to eight successful personal write probes under
`data/users/<id>/private/`. Only those exact probes can answer true offline. A pending batch
still requires an online unlock, the original account, current version and fresh write access.
Server policy applies again to every write.

## People

| Declare | Adds |
| --- | --- |
| Nothing | `isOwner()`, `canEdit()`, `can("read", path)` and `can("write", path)` |
| `"user": {}` | `id()` and `me()`: a stable ID for this person in this workspace |
| `"scopes": ["profile"]` | `name()`, `avatarUrl()`, `profiles(ids)` for up to 100 people, `search(text)` for up to 10 |
| `"scopes": ["email"]` | `email()`, and email addresses in the results |

- These calls never reject. They return `null`, `""` or `false` when there is nothing to tell. `id()` is
  `null` for visitors who are not signed in.
- Names of other people are available only to members of the artifact's workspace, and only for members
  who can open the artifact. Email addresses are limited to members too.
- Account IDs are never given out.

## Permissions

`permissions.state(name)` returns `"granted"` or `"unavailable"`. With a list of names, or without an
argument, it returns an object with the granted ones. `request` does the same and never asks the visitor.
`db` counts as granted when it can be read. Use `user.can("write", path)` before you show a form.

## Comments

- `anchorFor(elementOrSelector)` returns a target, or `null`.
- `openComposer(target)` opens the reader's comment box there, or for the whole file without a target.

The visitor writes and sends the comment. A page cannot read, write or change comments. The capability is
`null` for people who cannot start a discussion.

## Self-publishing

`artifact` and `self` are the same object.

- `metadata()` returns `{title}`.
- `publish(html)` replaces the entry page. `publish([{path, content, ifMatch}])` changes or adds text files
  and keeps the rest. `ifMatch` is optional: the SHA-256 of the file as it was. Both return `{versionId}`.

A page can send its own HTML: `publish("<!doctype html>" + document.documentElement.outerHTML)`. The server
takes out what it added to the page: its scripts, its `<base>`, the reader's theme and the comment marks. What
your own scripts changed on the page is saved with it.

Only someone who can edit the content can publish, through the main link or an edit link. Otherwise the
call rejects with `not_writer`. If another version was published meanwhile, or `ifMatch` differs, it rejects
with `conflict`. Reload the page and try again. Declare `"publish": false` to offer `metadata()` only.

Uploaded documents and packages cannot be changed this way.

## App alerts

Declare `"alerts": true`. Signed-in readers who open the app directly in a web browser can choose
**More → App alerts**. Rest timers, group activity and reminders start off and have separate controls.
Each choice belongs to one account and app in this browser. Turning a category off cancels its pending
alerts. Readers can also cancel one scheduled alert in the same dialog. Share links and unsupported
hosts return `null`.

```js
const alerts = await window.reslope?.use("alerts");
const until = Date.now() + 60_000;
const secondsLeft = () => Math.max(0, Math.ceil((until - Date.now()) / 1000));
const accepted = await alerts?.schedule({ id: "break", kind: "rest", at: until });
// On a change, schedule the same id again. On Skip, await alerts?.cancel("break").
```

- Keep the deadline in the app's saved state. Use `secondsLeft()` to render the countdown on each tick
  and when the page becomes visible again, even if access is denied or the device is offline.
- `await alerts.status()` returns booleans for `rest`, `group`, `reminder` and `background`.
  A grant from `permissions.state("alerts")` only means the host offers these controls.
- Use `group` for relevant new events from a subscription, skipping the initial snapshot. Use
  `reminder` for a future deadline. All alerts go only to the current reader. The host supplies
  fixed text and accepts no message, recipient, URL or device identifier.
- `schedule` returns true when queued. Muted, invalid, unavailable or over-limit requests return false.
  Use a stable ID of 1–64 ASCII letters, digits, underscores or hyphens. The time is Unix milliseconds,
  up to seven days ahead, with five seconds of tolerance for a just-arrived event. At most 16 alerts
  may wait per app and account. `cancel(id)` returns true even if the alert is already gone.
- Keep the app open and online. The host checks the account and access to the scheduling version
  again before delivery. A visible reader gets an in-app message. Background delivery also requires
  a separate opt-in and browser permission. A running hidden tab can use a system notification.
  A closed or suspended browser cannot be relied on to wake up. On return the reader checks missed
  deadlines, dropping rest timers over five minutes late and other alerts over an hour late.
  Only one rest alert per ten seconds and one of each other type per minute is shown.

## Downloads

Call `save({filename, data})` when the visitor clicks. `data` is text, a `Blob`, an `ArrayBuffer` or a typed
array of at most 10 MiB. The reader shows the name and size and asks before it saves. An `.html` file made from
the page's own `outerHTML` is saved without what Reslope added to the page for this visitor.

These extensions work: `csv`, `docx`, `epub`, `gif`, `html`, `jpeg`, `jpg`, `json`, `md`, `mp4`, `pdf`, `png`,
`pptx`, `svg`, `ttf`, `txt`, `webm`, `webp`, `xlsx`, `zip`.

The result is `{status: "saved"}`, or the call rejects with:

| Code | Meaning |
| --- | --- |
| `declined` | The visitor said no |
| `rate_limited` | Another download is still open |
| `rejected_extension` | The extension is not in the list |
| `bad_request` | The name or data is not valid, or too large |
| `unavailable` | Not allowed here any more, or the file could not be saved |
| `request_unknown` | The call has a `requestId` or an `exportToken`, which are not supported |

## Connectors

`run(name)` refreshes one connector and `status()` lists them. See
[live artifacts](LIVE-ARTIFACTS.md#refresh).

## How the frame talks to the server

`src/lib/artifact-data-runtime.ts` is added to each page before its own scripts. It sends JSON-RPC
messages to the reader (`packages/artifact-host/src/artifact-host.ts`), which accepts them only from its own frame and calls
`/api/v1/artifacts/<slug>/data/*` with the visitor's session or share link. The page never sees either of them. The
messages are typed in `packages/contracts/src/artifact-data-runtime.ts`.

A page's files are served under a key that is valid for 30 minutes. After that, files the page has not
loaded yet return 404 until the reader is reloaded. Data requests keep working.

Pictures made from a page with data show only what a visitor without an account may see. When the data
changes, the old picture is not used any more. Link previews for other sites and Slack never contain
data.

## Tests

```sh
bun --bun vitest run test/artifact-runtime.test.ts test/artifact-runtime-db.test.ts test/artifact-host.test.ts
bun run build && E2E_CHROME=/path/to/chromium bun run test:runtime:browser
```

The second command needs Docker for its database, or a PostgreSQL 18 server in
`RESLOPE_TRANSPORT_TEST_DATABASE_URL`.
