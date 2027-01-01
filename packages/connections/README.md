# @reslope/connections

A connection is one account on one installation. Several accounts can share a
server. Each has an id, a label, creation and update times in milliseconds, and
an account with a subject, email and display name when known. The first entry
becomes current. Removing the current entry selects the first remaining one.

```ts
import { createConnections, memoryStores } from "@reslope/connections";

const connections = createConnections(memoryStores());
const { id } = await connections.add({ baseUrl, account }, tokens);
const accessToken = await connections.credentialsForRequest(id, requestUrl);
```

Use one instance per profile. Supply two async adapters in place of the test
stores. Both return `null` for a missing entry and throw on I/O failure.

- `store` reads and atomically writes the JSON list. Unversioned lists gain
  a selection and version 1 on the next write. Missing or unreadable JSON
  yields an empty list. Within a list, keep the first valid row per id.
  Newer versions block edits.
- `secrets` reads, writes and removes a `Secret` by connection id in a keychain,
  secure store or mode 0600 file. Keep the base URL with the tokens so changing
  the public list cannot redirect a credential. Removing an entry leaves a
  secret bound to a different address untouched.

Use `list`, `get`, `rename`, `remove`, `current` and `setCurrent` for management.
Reserve `readTokens` and `replaceTokens` for session management. Concurrent
`refresh(id, async (tokens, baseUrl) => nextTokens)` calls share one operation
per id. The client supplies the network call and decides when to refresh.
Provide `createId` if the runtime lacks `crypto.randomUUID()`.

Failures are a `ConnectionError` with a `code`. To say why a refresh failed,
throw one with the facts in `detail`. The text of any other error is dropped,
because it could hold a token.

## Read an address and check a server

`@reslope/connections/check` holds what the desktop and phone apps do with an address
that a person types. The command line does not use it.

```ts
import { checkServer, readAddress } from "@reslope/connections/check";

readAddress("team.example.test/reslope", false); // { baseUrl, allowInsecureHttp }, without a request
await checkServer(typed, agreed, read);          // { found: { baseUrl, allowInsecureHttp, name } }
```

Both answer `{ problem, address }` for an address that cannot be used. Each app has its
own words for a problem. `old` carries the server's `release` if it says one.

An app that needs more than the first version of the API passes the
[names of the features](../../docs/API.md#what-a-server-can-do) as the last argument. A
server that lacks one is `old`. Servers up to 0.3.2 list none.

- A bare name means `https`. `localhost`, `127.x` and `[::1]` mean `http`, and so does a
  name that ends in `.localhost`.
- Schemes other than `http` and `https`, and a user or password, are `invalid`.
- `http` is `insecure`, except to `localhost`, `127.x` and `[::1]`. That includes the local
  network and names that end in `.localhost`, because some systems ask the network where
  such a name is. Pass `true` only if the person agreed. The saved connection keeps `allowInsecureHttp`, so an app can stop
  using it when the person changes their mind.
- The path stays. The query and the fragment are dropped.
- `read` supplies the request: no cookies, no redirects, and a limit on time and size.

## Sign in, open a session and sign out

`@reslope/connections/sign-in` holds the steps of
[signing in to an app](../../docs/APP-SIGN-IN.md) for the desktop and phone apps.
It imports nothing from Node.js, Electron or React Native and writes no logs.

```ts
import { createSignIn } from "@reslope/connections/sign-in";

const signIn = createSignIn({ connections, platform: { send, randomBytes, sha256 } });

const attempt = await signIn.start({ baseUrl, redirectUri: "http://127.0.0.1:4777/signed-in" });
openInBrowser(attempt.address);
const result = await attempt.finish(returnedAddress); // { connection, added }

await signIn.openSession(id, accountFetch); // { accountId, expiresAt? }
await signIn.keepAlive(id);
await signIn.signOut(id);                   // { endedOnServer }
```

Each call answers `{ ok: true, value }` or `{ ok: false, reason }`. Only mistakes
in the program throw, such as an invalid server address in `start`.

| Reason | Meaning |
| --- | --- |
| `offline` | No answer in 15 seconds, a server error, or an answer that is not the server's own, such as a firewall's 403. Nothing was lost |
| `busy` | Too many requests. Wait `retryAfter` seconds |
| `signed-out` | No valid sign-in for this connection: sign in again. `ended: true` is there only if the server itself refused to renew it (400 `invalid_grant`), so nothing brings it back. An app can then delete what it kept for that sign-in |
| `declined` | The person pressed Cancel on the approval page |
| `wrong-account` | Somebody else signed in. `account` says who, and the new tokens were revoked |
| `already-signed-in` | Only with `onlyNew`. `connection` says which one. It stays as it is, and the new tokens were revoked |
| `invalid-return` | Not the return of this attempt. Ignore it and keep listening |
| `expired` | The code was exchanged too late: start again |
| `too-old` | The server is from before 0.3.1, or knows only a newer API. `release` is there if the server says it. After a 404 the server itself has to say so at `/api/v1/instance`. Without a valid answer there it is `offline`, because a proxy also answers 404 while the server is away |
| `storage` | The store or the secret store failed |

- **`start`** stores nothing. To sign in again to one connection, pass
  `connectionId`. To add another account, pass `chooseAccount: true`. The address
  works until `finish` succeeds or you call `cancel()`. An attempt lives in memory:
  if the app was closed meanwhile, drop the return and start again.
- **`label`** in `start` is the name of a new connection, for example the server's. It
  is cleaned with `cleanName`. Without a name the connection has the person's email. One that
  is there already keeps its name.
- **`onlyNew: true`** in `start` is for "Add account". If the person who comes back is
  signed in here already, `finish` answers `already-signed-in` and their connection keeps
  working. The same address then takes another account. An account that you signed out
  of but kept in the list is signed in again, with `added: false`.
- **`acceptAccount`** in `start` can restrict a new connection to the account
  that created a shortcut. If the verified account fails the check, `finish`
  returns `wrong-account` and revokes the new approval. Existing connections
  keep their tokens. The person can try the original account again.
- **`finish`** renews the connection if the person already has one on this server.
  It first ends the earlier approval and its session, so call `openSession` next. If
  the server does not confirm that, nothing changes here: open the address again.
  If the store fails after that (`storage`), the person is signed out here, and tokens that
  no longer work can stay in `secrets`. `openSession` then says `signed-out`, and signing in
  again without `onlyNew` repairs it.
- **Names and emails of people** are cleaned before the app gets them: no line breaks,
  control characters or characters that turn the text around, and at most 60 characters
  for a name. Some characters that show as nothing can stay between others. Draw them as
  plain text that can be cut off. For other names from a server, such as an author's, use
  `cleanName` from `@reslope/connections/names`.
- **An approval nobody keeps**, for example of a wrong account, is ended too. If the
  server fails twice, it stays under **Apps and tokens** in Settings until it runs out.
- **`openSession`** is safe at any time. It first asks whether the session is still
  good and then opens nothing. `expiresAt` is there only for a new session, if the server says it. Calls
  for one connection at the same time share the result.
- **`keepAlive`** belongs at the start of the app and once a day. It renews the
  tokens only when the last renewal was over a week ago, and then uses the new
  ones once, so that the old ones stop working.
- **`signOut`** deletes the tokens and keeps the connection in the list. To remove
  an account: stop its requests, call `signOut`, close its views and clear its
  cookie store, then call `connections.remove`.

What the app has to supply:

- **One instance** for each profile, in one process. Two could renew the same
  tokens, and that ends the sign-in.
- **`platform.send`**, a `fetch` without a cookie store, and an **`accountFetch`** for
  each connection with a cookie store of its own. Both must obey `redirect: "error"`
  and must not add an `Origin` header, or the server refuses to open a session.
- **An empty cookie store after every `signOut`**, also an offline one, and before the
  next `openSession`. The server may still know the old session, and a later sign-out
  would not end it.
- **`secrets`** in the system's keychain or secure store, one small entry for each
  connection.

## Requests

`@reslope/connections/requests` gives every connection a `fetch` of its own. It
reaches only the connection's server, carries only its session and opens a new
session when the old one has ended.

```ts
import { createRequests } from "@reslope/connections/requests";

const requests = createRequests({ connections, signIn, network });
const client = createArtifactClient({ baseUrl, fetch: requests.fetchFor(id) });
await requests.signOut(id); // instead of signIn.signOut
```

- **Desktop:** `network` is `{ send: (id, url, init) => session.fromPartition("persist:" + id).fetch(url, init) }`.
  The partition keeps the cookie. Clear it after `signOut`.
- **Phone:** `send` calls a `fetch` without a cookie store. Also give `cookies`, which
  reads, writes and removes one secure store entry per connection, apart from the tokens.
  Only the session cookie is stored.
- **An entered passcode**, on the phone: after a successful
  [`main-sharing/unlock`](../../docs/API.md#unlock-a-link) the server's proof stays in memory
  and goes with the session to the same server, until it ends, for 12 hours at most.
  Sign-out, another person and a restart of the app drop it. A new passcode makes it
  worthless on the server. A passcode for a separate share link is not remembered.
- **`send` must obey `signal`.** Sign-out ends a session that is still being opened, and
  waits until that request has ended. After that `send` must not store a cookie.
- **Addresses** are complete. One outside the connection, a `Request`, or a `Cookie`,
  `Authorization`, `Origin` or `Reslope-Account` header throws before anything is sent.
- **The right person or nobody.** Every request with the session
  [names its account](../../docs/API.md#say-which-account-a-request-is-for). If the server
  answers `session_ended`, nothing has begun: a new session is opened and the request, also a
  write, is sent once more. Nothing else is ever repeated.
- **Without the session:** pass `credentials: "omit"` for what works with a ticket, such as
  an upload handoff. The server refuses the account's name there.
- **Older servers**, up to 0.3.3, ignore the name. Their answers do not repeat it, so each
  request first asks who is signed in. One gap stays: if the session ends between
  that question and the request, the server treats the request as one from a visitor.
  The same can happen around the moment when a server goes back to such a release while
  the app is running.
- **Failures** throw a `RequestError`. Its `failure` has the reasons above, or `cancelled`
  (your signal ended a write that was already sent), `session-ended` (a stream cannot be
  sent again: make the request again) or `no-cookie` (`send` shows no cookie that the
  server takes). A read or an unsent write that you end throws the signal's own reason.
- **Unconfirmed writes.** If `unconfirmed` is true, the write may have been carried out:
  look before you send it again. Any other answer is a normal `Response`, but after a 5xx,
  or a 401 without `session_ended`, a write is just as uncertain.
- **Time limits** are yours: pass a `signal`. Only opening a session has a limit.
- **Remove an account:** `requests.signOut`, close its views, clear its cookie store, then
  `connections.remove`. Running requests end with `signed-out`.

## Read a link from the browser

`@reslope/connections/browser-link` reads "Open in the app" from a page. The command line
does not use it. Any site can make such a link, so nothing in it counts before this check.

```ts
import { accountsFor, readLink } from "@reslope/connections/browser-link";

const link = readLink(text, scheme);           // { server, address, account? }, or null
accountsFor(link, await connections.list());   // all accounts of exactly this server, or the one it names
```

Each app names its own `scheme`; there is no default. The link is
`<scheme>:/open?url=<artifact>&account=<subject>`. Only `version`, `comments`, `thread` and `message`
of the artifact's address remain. Desktop uses `account` only among accounts of that server. Mobile requires HTTPS and always asks when several accounts match.

## Compatibility with the current command line

- `baseUrl` keeps the mount path without a trailing slash, query or fragment.
  `credentialsForRequest` returns the access token or null. It rejects a
  different scheme, host, port or mount. A mount at `/team` covers `/team/api`
  but excludes `/team2`. Only request parameters after the mount can contain
  encoded slashes and percent signs. Decoding must not reveal dot segments,
  backslashes or nested routing escapes. Disable automatic redirects and
  check every destination before sending credentials.
- Call `importCliConfig({ baseUrl, email, tokens, knownBaseUrls })` once on
  migration. Map token filenames to file contents. Only supply additional
  URLs confirmed by the user. A key must match exactly one known URL.
  `skipped` reports unknown, ambiguous and empty entries by key and reason.
  The configured URL is retained even when signed out. No old files change.
- HTTP outside loopback requires `allowInsecureHttp: true` on that connection.
  Import preserves existing HTTP settings and returns the affected ids in
  `insecureHttp`. HTTPS connections cannot downgrade.

F2 owns migration timing, reauthentication for skipped keys, HTTP warnings,
environment overrides and coordination between CLI processes.
