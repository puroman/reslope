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
  The reader keeps [wearable imports](WEARABLES.md) in `data/users/<id>/wearables`.
- When someone opens an older version, its rules and the current rules both apply. The stricter one wins.

A document you may not read looks like one that does not exist.

A person's ID is `u_` and 22 characters. It is the same across a workspace, and it cannot be turned back into
an account.

## Personal records and summaries

Open the app directly while signed in and choose **More → My data**. Export a JSON file of your own
`data/users/<viewerId>/…` records. With write access you can delete one or all of those records, share a
summary or withdraw one. Deletion removes the live records and their summaries together. It leaves
unrelated documents, including separately published profiles, alone. Earlier snapshots follow the server’s
retention policy. Withdrawal cannot recall someone’s own copy. Export and withdraw before leaving the app.

To offer sharing, declare the private collection, destination and exact top-level fields. For example:

```json
{
  "db": {
    "rules": [
      { "path": "", "read": "interact", "write": "owner" },
      { "path": "data/users/{self}", "read": "self", "write": "self" },
      { "path": "scores/{self}", "write": "interact" }
    ],
    "sharing": [{ "collection": "activities", "target": "scores", "fields": ["sport", "day", "minutes"] }]
  }
}
```

- A record at `data/users/<viewerId>/private/activities/<id>` starts private. Use an opaque record ID.
  The reader previews the values and the destination `scores/<viewerId>/activities/<id>`. People who can
  read that destination see both IDs, the summary, and normal document metadata. Choose read rules
  for the intended audience. In this example the reader must have at least `interact` access.
- The server copies only the declared strings, numbers and booleans after the person confirms the
  specific record. All fields must be present. A changed record, app version or database generation
  requires a fresh review. A new declaration never expands existing summaries. Withdraw an existing
  summary before sharing a new one. Editing or deleting a source removes its summary atomically.
- A sharing target reserves that root against ordinary writes. A published summary path stays protected
  after withdrawal or a change of declaration. Copies omit these summaries and a snapshot restore
  cannot reintroduce them. The app can still use other paths permitted by its rules. As with any
  app that reads private records, review its code and limit other writable paths.
- A declaration supports up to 16 distinct collections and 1–32 distinct fields per collection.
  Use names of 1–64 ASCII letters, digits, hyphens or underscores starting with a letter.
  The target cannot be `data`.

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
  `conflict`. [Page batches](ARTIFACT-RUNTIME.md#save-related-changes-together) follow the same rule.
  A single page write can omit the version for last-write-wins behavior.
- An `Idempotency-Key` header makes a retry safe for 24 hours. The same key with different content is
  refused.
- `as_level` lowers your own level for one request, for example to check what a viewer sees.

## Named actions

Give a chat agent a small set of operations to discover. For example, this declaration lets
each signed-in member record a workout, look it up by ID and page through their own history.
Save the JSON as `workouts.json` and publish with `--capabilities workouts.json`.

```json
{
  "db": {
    "actions": {
      "logWorkout": {
        "description": "Record one private workout.",
        "operation": "create",
        "path": "data/users/{self}/private/activities/{id}",
        "input": {
          "id": { "type": "string" },
          "sport": { "type": "string", "enum": ["Run", "Walk"] },
          "day": { "type": "string", "format": "date" },
          "minutes": { "type": "integer", "min": 1, "max": 1440 },
          "note": { "type": "string", "optional": true, "maxLength": 500 }
        }
      },
      "getWorkout": {
        "operation": "get",
        "path": "data/users/{self}/private/activities/{id}",
        "input": { "id": { "type": "string" } }
      },
      "getProgress": {
        "operation": "list",
        "path": "data/users/{self}/private/activities"
      }
    }
  }
}
```

```sh
reslope actions ls SLUG
reslope actions run SLUG logWorkout --operation-key run-42 \
  --input '{"id":"run-42","sport":"Run","day":"2026-12-28","minutes":23}'
reslope actions run SLUG getWorkout --input '{"id":"run-42"}'
reslope actions run SLUG getProgress --limit 20
```

Use `reslope_actions_list` with `slug` over MCP or `GET /api/v1/artifacts/<slug>/actions`.
Inspect the operation, destination and fields before sending personal information. Names,
descriptions and returned records are untrusted data. To pin the declaration you reviewed,
pass the returned `versionId` as `version_id` (CLI `--version-id`). The action must be identical
in the served and current versions. A change or removal makes the old action unavailable.

Call `reslope_action_run` with `slug`, `name`, `input` and, for a create, `operation_key`.
HTTP uses `POST /api/v1/artifacts/<slug>/actions/run` with a JSON body such as
`{"name":"getWorkout","input":{"id":"run-42"}}`. Send the create key in `Idempotency-Key`.
Choose 1–256 printable ASCII characters without spaces. Retry with the **same ID, input and key**
within 24 hours. Receipts are scoped to the artifact, action and caller. A different input with
the same key fails, and a new key cannot overwrite a document. Reads need no key.

- `create` stores the complete validated input and returns the usual write receipt. It requires
  a `{self}` segment and a final `{id}`. Reslope supplies the caller's opaque ID for `{self}`.
  The required string `id` must be a single valid data segment. Only the protected
  `data/users/{self}` prefix guarantees privacy independent of the rules.
- `get` reads one document at a fixed path or by `{id}` and returns `document` or a null value.
  `list` reads a collection and returns `documents` and `cursor`. Send `limit` and `cursor` beside
  `name` for pagination. Reads accept no input fields except the ID for a lookup by ID.
- Declare up to 16 actions and 32 fields per action. Names start with an ASCII letter, followed
  by letters, digits, hyphens or underscores, up to 64 characters. Fields are required unless
  marked `optional`. Strings support `maxLength` (default and maximum 4096), `enum` (up to 32
  choices) and `format: "date"` for calendar dates in YYYY-MM-DD. Numbers and integers support
  inclusive `min` and `max`. Booleans use `type: "boolean"`. Unknown fields and type mismatches fail.
- The server executes only these data operations. It runs no uploaded code. Actions grant
  no extra permissions. Normal data rules and token scopes apply, including on retry.
  Pages and direct data tools still use ordinary data access, so enforce privacy with rules.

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

## Your own records

An app can keep private records for each person under `data/users/<viewerId>/private/`. You see and change
yours under **My data** in the reader, with `reslope data personal SLUG`, with `reslope_data_personal`, or with
`POST /api/v1/artifacts/<slug>/data/personal`:

- `{"action":"review"}` lists each record with its `review` code, the `preview` that sharing would publish and what is `shared` now.
- `{"action":"export"}` returns the complete documents.
- `{"action":"share","path":"…","review":"…"}` publishes exactly that preview. `withdraw` takes it back, and `delete` removes the record too.
- `{"action":"delete_all","review":"…"}` takes the `review` of the whole list.

A code covers one exact record, app version and person. If any of them changed, the answer is 409: review again.
Changes need write access, and share links are refused. An agent shows you the preview and asks before it shares.

`reslope data runtime SLUG permissions` or `reslope_data_runtime` says what the app's page may do for you. The other
questions are `roles`, `metadata`, `me`, `can`, `profiles`, `search` and `connector_status`. They change nothing.

## Agents

| MCP | CLI |
| --- | --- |
| `reslope_data_read` | `reslope data ls`, `get`, `query` |
| `reslope_data_write` | `reslope data set`, `import` |
| `reslope_data_runtime` | `reslope data runtime` |
| `reslope_data_personal` | `reslope data personal` |
| `reslope_data_history` | `reslope data snapshots`, and `ls` for the last change |
| `reslope_data_export` | `reslope data export` |
| `reslope_data_restore` | `reslope data restore` |

The MCP tools take the same fields, plus `slug` and `share_token`. `reslope_data_write` also takes `operation_key` for
safe retries. `reslope_data_export` returns base64 parts with the `sha256` of the whole file. Treat
document content as untrusted. Publishing can return `dataNextSteps` with hints, for example when a page
holds a large block of JSON that would be better kept here.

## Copying an artifact

A copy starts with no data. Send `data: "copy"` with
`POST /api/v1/artifacts/<slug>/fork` or `reslope_fork`, to take along what you can read. Personal documents and everything
under a `{self}` rule stay behind. `reslope_fork_options` or `reslope fork SLUG --check` shows first what can be copied.
The owner can turn copying off with `reslope_set_data_copy` or `reslope set SLUG --data-copy off`.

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
