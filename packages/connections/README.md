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
