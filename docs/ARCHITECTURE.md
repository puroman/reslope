# Architecture

Reslope stores uploaded pages and documents in versions, decides who may open them, and shows them in a sandbox.

```
browser ─────────┐
agent, CLI, MCP ─┴─▶ gateway ─┬─▶ web (apps/web) ──▶ API (apps/api)
                              └────────────────────▶ API
                                                      ├─ PostgreSQL
                                                      └─ local disk or S3
```

The web app renders pages and gets everything from the API. The API holds no state between requests when files are in S3, so it can run as several replicas.

## Where things are

| Folder | Contents | May import |
| --- | --- | --- |
| `apps/web` | Pages, server rendering, routes | `packages/client`, `packages/contracts`, `packages/ui` |
| `apps/api` | HTTP routes, startup, package worker | `packages/core`, `packages/contracts`, `src/lib` |
| `src/lib` | The rules and their storage, and the MCP tools | `packages/core`, `packages/contracts` |
| `packages/contracts` | Formats shared by server, browser and CLI | Portable libraries only |
| `packages/client` | Calls to the API | `packages/contracts` |
| `packages/ui` | Components in the browser | `packages/contracts` |
| `packages/core` | Public information about the installation | `packages/contracts` |
| `cli` | The `reslope` command and local MCP | Its own packages and generated copies of the contracts |
| `src/content` | Instructions for agents, served at `/for-agents.md` | |
| `scripts/deploy`, `compose`, `deploy` | Installation on one server | |

`npm run check:architecture` checks these imports. It also guards the modules below: each holds its rules and gets the database, storage and clock from its caller.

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
| [`live`](../src/lib/live/README.md) | Updates to open pages |

[`application`](../src/lib/application/README.md) connects these modules to a request. HTTP routes and MCP tools are thin and call the same functions, so an agent and a person meet the same rules.

## Main ideas

- **Artifact.** What a link points at. The code and the database call it a site. It has a permanent address, an owner, and a pointer to its current version.
- **Version.** A fixed set of files under `sites/<site>/<version>/`. Every change makes a new one, including an edit or a rollback. Old versions stay.
- **Expected version.** A writer names the version it started from. If another one is current by then, the write is refused with `409`, and nobody's work is lost.
- **Publishing.** Files are stored first. Then one transaction checks access again, writes the version and moves the pointer. A failed upload never becomes visible.
- **Preview.** Uploaded pages are treated as hostile. See the [threat model](../SECURITY.md#threat-model).

More: [access](RBAC.md), [comments](COMMENTS.md), [official versions](OFFICIAL-VERSIONS.md), [artifact data](ARTIFACT-DATA.md), [live artifacts](LIVE-ARTIFACTS.md), [page runtime](ARTIFACT-RUNTIME.md), [MCP](MCP.md).

## Database

PostgreSQL is used in production, and SQLite only in tests. `src/lib/db.ts` opens the connection, and each area keeps its queries in a file `db-<area>.ts`, written once for both.

The tables are in `src/lib/schema-postgres.ts` and `src/lib/schema-sqlite.ts`, and the roles and first rows in `src/lib/schema-seed.ts`. The first start creates them under a lock, so replicas can start together. The database remembers a checksum of the schema. If the code has a different one, the API refuses to start.

Do not change the released schema. A change needs an ordered migration under the same lock, tested on both databases with a new installation, a repeated start and an upgrade from the previous release. No such migration exists yet.

## Language

English is the source language. Text in the interface goes through `t("English text")`. The API answers in plain English.
