# Live artifacts

A live artifact shows current data from another service, such as PostHog, Stripe, Linear or a Google
document. The artifact says what to fetch. Its owner connects the account and approves it. The server
fetches on a schedule and stores the result as [artifact data](ARTIFACT-DATA.md), where the page reads it.

The page and the agent never see the key.

## Declare what to fetch

`capabilities.connectors` holds up to 4 connectors with up to 8 requests each:

```json
{
  "db": { "rules": [{ "path": "", "read": "view", "write": "admin" }] },
  "connectors": {
    "numbers": {
      "type": "posthog",
      "host": "us.posthog.com",
      "project": "123456",
      "every": "1h",
      "run": "admin",
      "requests": {
        "by_day": { "endpoint": "paywall_by_day", "into": { "collection": "periods", "key": "date" } },
        "countries": { "endpoint": "country_breakdown", "into": "meta/countries" }
      }
    }
  }
}
```

- `every` is a whole number with `m`, `h` or `d`, from `1m` to `7d`. Use `10m` or more if you can.
- `run` is the level a visitor needs to refresh from the page. Without it, that is `admin`.
- `into` as a path stores the whole answer in one document. With `collection` and `key`, each row becomes a
  document named after that field. In a [site](SITES.md#records) the rows of a collection that its rules declare
  become drafts, and nothing goes public by itself.
- Never put a key in the declaration or the page.

| Type | A request |
| --- | --- |
| `posthog` | `endpoint`: a query saved as an endpoint in PostHog, and optional `variables`. `host` is `us.posthog.com` or `eu.posthog.com`. |
| `anthropic`, `openai` | `model`, `prompt`, `max_tokens`, and optional `inputs`: documents to send along. The answer is stored as text in one document. |
| `google_docs` | `documentId`: the part of the address between `/document/d/` and the next slash. Stores the title and text. |
| `linear` | `project`: its exact name, and optional `fields`. Stores up to 1,000 issues. Or `post` to `/graphql` with one query, using a key. |
| `revenuecat`, `stripe`, `github`, `sentry`, `slack` | `get`: a path that only reads, and optional `query` |
| `notion` | The same, or `post` to search or to query a data source |
| `http` | `get` on one HTTPS `host`, and `keep`: the top-level fields to store. `auth` names the header for the key. |

## Connect and approve

Only the owner can do this: in the **Live** panel, signed in with a browser, or through an agent or command line that
they gave the power `connectors`. Ordinary tokens, connected apps and the operator token are refused.

1. Read what will be fetched and who can see the result.
2. Enter a key, or choose **Connect Google** or **Connect Linear**. For an `http` connector, confirm the host
   that issued the key. Use a key that can only read.

### With a command or an agent

`reslope login --allow connectors` asks for the power. A person approves it in the browser, and it ends after 30 days.
Removing a key needs the power `sign-ins` instead.

| Step | CLI | MCP |
| --- | --- | --- |
| Read what it declares | `reslope connectors show <slug>` | `reslope_connector_status` with `declarations: true` |
| Store or replace a key | `reslope connectors set-key <slug> <name> --key-file <file>` | `reslope_connector_set_key` |
| Approve a change | `reslope connectors approve <slug> <name>` | `reslope_connector_approve` |
| Connect Google Docs or Linear | `reslope connectors connect <slug> <name>` | `reslope_connector_connect` |
| Disconnect | `reslope connectors disconnect <slug> <name>` | `reslope_connector_disconnect` |

- **Prefer `--key-file` or the panel for a key.** What you give to the MCP tool also passes through the model.
- **Connecting gives a link** that works for ten minutes. Open it in any browser, sign in with the same account and consent
  at Google or Linear. Ending the token also ends the attempt.
- **`declaration_hash` ties the approval to what was read.** If the declaration changed since, nothing is stored.

### After a change

Any change to the connectors stops all of them until the owner approves again. If one of them is of type `http`, `anthropic`, `openai`,
`google_docs` or a Linear project, a change to the data rules does the same. A new host also needs a new key. Other
page edits change nothing.

Google and Linear must first be set up by the
[operator](../SELFHOST.md#live-artifacts). Google gives read access to all documents of the account.
Reslope asks only for the ones in the declaration. **Disconnect** deletes the stored access. To withdraw it at Google
as well, use [your Google account's connections](https://myaccount.google.com/connections).

When an artifact changes owner, its Google access is deleted and a Linear project connection stops working until the new owner
connects. Connectors with a key continue with that key. Replace it if the new owner should not use it.

## Refresh

The server checks for due connectors at least every 30 seconds. After a restart it does not catch up on missed
runs. A run can also be started by hand, once a minute per connector:

| From | How |
| --- | --- |
| MCP | `reslope_connector_run`, `reslope_connector_status` |
| CLI | `reslope connectors run <slug> <name>`, `reslope connectors status <slug>` |
| The page | `const live = await window.reslope.use("connectors")`, then `live.run(name)` or `live.status()` |

MCP and the CLI need edit access. The page needs a signed-in visitor with the level in `run`. There is an
[example of a refresh button](../src/content/publish-skill.md#refresh-from-the-page) in the agent
documentation.

New results reach open pages through `onSnapshot`. Every document has `fetchedAt`. A row that disappears at
the source stays until you delete it. A large result is written in groups of 50, so a page can briefly show
part of it.

| State | Meaning |
| --- | --- |
| `needs_key` | Waiting for a key or a connection |
| `needs_approval` | The declaration changed |
| `live` | Running |
| `stopped` | The service refused the key, or five runs in a row failed. The panel shows why. |

The page keeps showing the last data in every state. Publishing returns `liveNextSteps` with the link for the
owner.

## Safety

- **Keys are encrypted twice**, for one artifact, connector and host. The master key is in
  `RESLOPE_SECRET_KEYS`, not in the database. No route, tool or export returns a key. The panel shows its last
  four characters, except for Google and Linear connections.
- **Requests go only to the approved host**, over HTTPS, to a public address, without following redirects. They end
  after 20 seconds or 2 MiB. An answer that contains the key is not stored.
- **The database and `RESLOPE_SECRET_KEYS` together open every key.** Keep them apart in backups.
- **Models** can use up to 50 calls and 200,000 tokens a day per connector. After that it waits for the next day
  (UTC). Their input can only be documents that every visitor may read.
- **Results follow the data rules of the artifact.** Check who can open it before you connect a private source.
  Someone who may copy the artifact can copy the data, but not the key.
- Agents should treat fetched content as untrusted.

## HTTP API

Paths start with `/api/v1/artifacts/<slug>`.

| Request | Who | Purpose |
| --- | --- | --- |
| `GET /connectors` | Editors | Declaration and state. `?view=status` for the state only. |
| `POST /connectors/<name>/run` | Editors | Run now. 429 with `Retry-After` when it is too soon. |
| `PUT, DELETE /connectors/<name>/secret` | Owner | Store `{key, declarationHash}`, or remove. A key has at least 16 characters. |
| `POST /connectors/<name>/approve` | Owner | `{declarationHash}` |
| `POST /connectors/<name>/google`, `/linear` | Owner | `{declarationHash}`; returns `authorizationUrl` |

The owner uses a browser session or a personal token with the
[scope](API.md#give-a-token-extra-powers) `connectors`, or `sign-ins` to remove a key.

`http` connectors also need `confirmedHost`. If the declaration changed since the owner loaded it, the answer
is 409.

To change only the declaration, send `{slug, expected_version, capabilities}` to `POST /api/v1/publications`,
the same to `reslope_update`, or use
`reslope update <slug> --capabilities <file> --expected-version <id>`.

`LIVE_CONNECTOR_E2E=1 make test-pg` runs the connector tests with a made-up service and key.
