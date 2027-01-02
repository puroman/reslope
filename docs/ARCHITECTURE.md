# Architecture

Reslope stores uploaded pages and documents in versions, decides who may open them, and shows them in a sandbox.

```
browser ─────────┐
agent, CLI, MCP ─┴─▶ gateway ─┬─▶ web (apps/web) ──▶ API (apps/api)
                              └────────────────────▶ API
visitor of a site ─▶ gateway ─▶ web ──▶ private listener of the API
                                                      ├─ PostgreSQL
                                                      └─ local disk or S3
```

The web app renders pages and gets everything from the API. The API holds no state between requests when files are in S3, so it can run as several replicas. In [local mode](LOCAL-MODE.md), one process answers for both on one loopback port.

With [Sites](SITES.md) on, the gateway sends every other host name to the web app, which decides by the host name alone. For a site it
asks a second listener of the API, which knows published content only. Pages, rules and plugins run in threads.

## Where things are

| Folder | Contents | May import |
| --- | --- | --- |
| `apps/web` | Pages, server rendering, routes | `packages/artifact-host`, `packages/client`, `packages/contracts`, `packages/ui` |
| `apps/api` | HTTP routes, startup, package worker | `packages/core`, `packages/contracts`, `src/lib` |
| `src/lib` | The rules and their storage, and the MCP tools | `packages/core`, `packages/contracts` |
| `packages/contracts` | Formats shared by server, browser and CLI | Portable libraries only |
| `packages/client` | Calls to the API | `packages/contracts` |
| `packages/artifact-host` | Answers the calls of an open artifact for shared data | `packages/contracts`, `packages/ui` |
| `packages/ui` | Components in the browser | `packages/contracts` |
| `packages/sites` | The rules file of a site, its pages, templates and plugins, without any I/O | `packages/contracts` |
| `packages/core` | Public information about the installation | `packages/contracts` |
| `cli` | The `reslope` command and local MCP | Its own packages and generated copies of the contracts |
| `src/content` | Instructions for agents, served at `/for-agents.md` | |
| `scripts/deploy`, `compose`, `deploy` | Installation on one server | |

`bun run check:architecture` checks these imports. It also guards the modules below: each holds its rules and gets the database, storage and clock from its caller.

| Module | Decides |
| --- | --- |
| [`access`](../src/lib/access/README.md) | Who may do what with an artifact |
| [`sharing`](../src/lib/sharing/README.md) | The main link, share links and shared folders |
| `sign-in`, [`delegation`](../src/lib/delegation/README.md) | Browser sessions; tokens, devices and OAuth |
| [`submission`](../src/lib/submission/README.md), [`uploads`](../src/lib/uploads/README.md), [`archives`](../src/lib/archives/README.md), [`packages`](../src/lib/packages/README.md) | What comes in, and how it is received and unpacked |
| [`publishing`](../src/lib/publishing/README.md), [`editing`](../src/lib/editing/README.md) | How a new version is made |
| [`storage`](../src/lib/storage/README.md) | Files of versions, on disk or in S3 |
| [`viewing`](../src/lib/viewing/README.md), [`documents`](../src/lib/documents/README.md) | Previews and document pages |
| [`reading`](../src/lib/reading/README.md), [`retrieval`](../src/lib/retrieval/README.md) | Reading and searching text |
| [`discussions`](../src/lib/discussions/README.md) | Comments and mentions |
| `hosted-sites` | Domains, host names, grants, records, media and audit of [Sites](SITES.md) |
| [`live`](../src/lib/live/README.md) | Updates to open pages |

[`application`](../src/lib/application/README.md) connects these modules to a request. HTTP routes ([address list](API.md)) and MCP tools are thin and call the same functions, so an agent and a person meet the same rules.

## Main ideas

- **Artifact.** What a link points at. The code and the database call it a site. It has a permanent address, an owner, and a pointer to its current version.
- **Version.** A fixed set of files under `sites/<site>/<version>/`. Every change makes a new one, including an edit or a rollback. Old versions stay.
- **Expected version.** A writer names the version it started from. If another one is current by then, the write is refused with `409`, and nobody's work is lost.
- **Publishing.** Files are stored first. Then one transaction checks access again, writes the version and moves the pointer. A failed upload never becomes visible.
- **Preview.** Uploaded pages are treated as hostile. See the [threat model](../SECURITY.md#threat-model).

More: [access](RBAC.md), [comments](COMMENTS.md), [official versions](OFFICIAL-VERSIONS.md), [artifact data](ARTIFACT-DATA.md), [live artifacts](LIVE-ARTIFACTS.md), [page runtime](ARTIFACT-RUNTIME.md), [MCP](MCP.md).

## Database

PostgreSQL is used in production, and SQLite only in tests. `src/lib/db.ts` opens the connection, and each area keeps its queries in a file `db-<area>.ts`, written once for both.

Every database starts from the schema of 0.1 in `src/lib/schema-postgres.ts` and `src/lib/schema-sqlite.ts`, with the roles and first rows from `src/lib/schema-seed.ts`. Those files never change. Everything since then is a migration in `src/lib/migrations.ts`.

At startup the API applies the migrations a database does not have yet, in order, under a lock and in one transaction. If one fails, nothing changes and the API does not start. A new database goes through the same steps, so it ends up the same as an upgraded one. `applied_migrations` records what ran, with a checksum.

To change the database, add a migration at the end of the list:

- Prefer additions: a table, an index, or a column that may be empty or has a default. The previous release then still starts, and an operator can go back to it.
- If the previous release cannot work with the result, set `breaking: true`. That release then refuses to start. Say so in the changelog. Releases up to 0.2.2 do not know this mark, so do not use it while people may go back to them.
- Write `sql` once if it runs on both databases, or once for each.
- Test it with `test/schema-migrations.test.ts`, on SQLite and with `make test-pg`.

## Language

English is the source language. Text in the interface goes through `t("English text")`. The API answers in plain English.
