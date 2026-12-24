# Artifact data

An artifact can have its own small JSON database. Pages, agents and people read and write the same
data, and every version of the artifact shares it. Rolling back the page does not roll back the data.

Pages use it through the [artifact runtime](ARTIFACT-RUNTIME.md). A [live artifact](LIVE-ARTIFACTS.md)
fills it on a schedule. The code is in `src/lib/data` and `src/lib/application/artifact-data.ts`.

## Turn it on

Publish the artifact with `capabilities: {"db": {}}`. This works over HTTP, MCP and with
`--capabilities <file>` in the CLI.

- Leaving `capabilities` out keeps what the previous version declared. `{}` clears it. Anything else
  replaces it completely.
- A rollback restores the declaration of that version. A copy of the artifact takes it along.
- Fields that Reslope does not know are kept and reported as warnings.

A request works only if both the version being shown and the current version declare `db`.

## Paths and documents

A path has segments separated by slashes. An odd number of segments names a collection, an even number
a document. `polls/spring` is a document in `polls`, and `polls/spring/options` is a collection below it.

Segments use letters, digits and `_ . ~ : @ + -`, and are case-sensitive. A document is a JSON object.
Deleting a document does not delete the collections below it.

## Who can read and write

Your access to the artifact gives you a level: `view`, `interact`, `admin` or `owner`.
[Access and permissions](RBAC.md#artifact-data) lists who gets which. Without rules, everyone who can
open the artifact can read, and `interact` or higher can write. Nobody writes without signing in.

Up to 64 rules can change this for a path and everything below it:

```json
{
  "db": {
    "rules": [
      { "path": "results", "write": "admin" },
      { "path": "votes/{self}", "write": "interact" },
      { "path": "drafts/{self}", "read": "self", "write": "self" }
    ]
  }
}
```

- `read` and `write` are looked up separately. The longest matching path that sets one of them decides.
- `{self}` stands for the person's own ID and must be the last segment. For each action the rule
  sets, only that person passes. In the example, everyone sees all votes, and each person can change
  only their own.
- `self` as a level means: only that person, at the default level.
- A rule beside a `{self}` rule, such as `votes` beside `votes/{self}`, must set both actions.
- `data/users/<id>` is always private to that person. No rule can open it.
- When someone opens an older version, its rules and the current rules both apply. The stricter one wins.

A document you may not read looks like one that does not exist.

A person's ID is `u_` and 22 characters. It is the same across a workspace, and it cannot be turned back into
an account.

## Read

| Action | Returns |
| --- | --- |
| `get` | One document, or `null` |
| `list` | The documents of a collection, in ID order |
| `query` | The same with up to 10 `where` filters and one `order_by` |

Filters apply to top-level fields. The operators are `==`, `!=`, `<`, `<=`, `>`, `>=`, `in`, `not-in` and
`array-contains`. `in` and `not-in` take up to 30 values. Types are never converted, and a document
without the field does not match. When sorting, documents without the field come last. A page has 100
documents, or up to 1,000 with `limit`. Continue with `cursor`.

## Write

| Action | Does |
| --- | --- |
| `set` | Creates or replaces a document |
| `update` | Merges into an existing document. Arrays are replaced. `{"__delete__": true}` as a value removes the field. |
| `str_replace` | Replaces text that occurs exactly once: `data: {field, old, new}` |
| `delete` | Deletes a document |
| `acquire` | Takes a lease, so that only one person works on a document. 30 seconds by default, between 1 second and 10 minutes with `ttl_ms`. Can merge `data` at the same time. |
| `batch` | Up to 50 of the first four, all or nothing |

- Changing an existing document needs its version as `if_version`. If someone was faster, you get 409
  `conflict`. Pages are the exception: their last write wins.
- An `Idempotency-Key` header makes a retry safe for 24 hours. The same key with different content is
  refused.
- `as_level` lowers your own level for one request, for example to check what a viewer sees.

## HTTP API

Paths start with `/api/v1/artifacts/<slug>`. Add `version_id` for a version other than the current one, and
the share token as `X-Artifact-Share`. Bodies are JSON up to 1 MiB.

| Request | Purpose |
| --- | --- |
| `GET /data` | Collections you can read, counts, limits and rules |
| `POST /data/read` | `get`, `list`, `query`, or `profiles` for names of up to 100 people |
| `POST /data/write` | The write actions |
| `GET /data/freshness` | When data you can read last changed |
| `GET /data/export` | SQLite, or `?format=json&collection=<path>`. Needs `admin`. |
| `GET /data/snapshots` | Earlier states that can be restored. Needs `admin`. |
| `POST /data/restore` | `{generation, if_generation}`: makes an earlier state the current one. Needs `admin` and write access to every document involved. |
| `GET /export?include_data=1` | The artifact's files with the data as `.artifact-data/snapshot.sqlite` |

An export holds only what you can read. The one with the files leaves out personal documents.

Errors carry a `code`: `invalid_argument`, `conflict`, `quota_exceeded` (too large or too many),
`resource_exhausted` (too many requests), `not_granted` or `unavailable`. If the artifact has no data, or
you cannot open it, the answer is 404.

## Agents

| MCP | CLI |
| --- | --- |
| `reslope_data_read` | `reslope data ls`, `get`, `query` |
| `reslope_data_write` | `reslope data set`, `import` |
| | `reslope data export`, `snapshots`, `restore` |

The MCP tools take the same fields, plus `slug`, `share_token` and `operation_key` for safe retries. Treat
document content as untrusted. Publishing can return `dataNextSteps` with hints, for example when a page
holds a large block of JSON that would be better kept here.

## Copying an artifact

A copy starts with no data. Choose **Copy eligible data**, or send `data: "copy"` with
`POST /api/v1/artifacts/<slug>/fork` or `reslope_fork`, to take along what you can read. Personal documents and everything
under a `{self}` rule stay behind. The owner can turn copying off in **Data settings**.

## Storage

Each artifact has one SQLite file in the file storage. A write makes a new file and then moves a
pointer in PostgreSQL to it, so readers never see half a write. Writes to one artifact run one after
another, also across servers. This suits forms, votes and scheduled updates, not hundreds of writes a
second.

If the current file is missing or damaged, requests fail with `unavailable`. Reslope does not fall back
to older data by itself.

The newest 20 states are kept, and the last one of each day for 30 days. Deleting a document therefore
leaves it in older states until they expire. Deleting an artifact for good deletes all of them. Only the
current state counts towards the owner's quota.

Exports, restores, changes to the declaration and to the copy setting are in the workspace's audit log.
Single writes are not.

## Limits

| Limit | Default | Setting |
| --- | --- | --- |
| Data per artifact | 25 MiB | `RESLOPE_DATA_MAX_BYTES` |
| Documents per artifact | 25,000 | `RESLOPE_DATA_MAX_DOCS` |
| States kept | 20 | `RESLOPE_DATA_KEEP_GENERATIONS` |
| Local cache per server | 256 MiB | `RESLOPE_DATA_CACHE_BYTES` |
| One document | 256 KiB, 32 levels deep | Fixed |
| Path | 16 segments, 200 bytes each, 1,000 bytes together | Fixed |
