# Reslope API

The API handles publishing, permissions, search, artifact data and MCP. For the full application, follow the [installation guide](../../README.md). To run only the API, install dependencies with Bun 1.5, configure `RESLOPE_DATABASE_URL` for a development database and run these commands from the repository root.

```sh
bun run build:archive
bun run --cwd apps/api build
bun run --cwd apps/api start
```

`RESLOPE_DATABASE_URL` is required. The API uses the existing authentication, PostgreSQL, filesystem or S3, and deployment configuration. The listener defaults to `127.0.0.1:4301`. Override the bind with `RESLOPE_API_HOST` and `RESLOPE_API_PORT`. A port of `0` assigns a free port. The API logs its listener and worker status and drains requests and jobs on SIGTERM or SIGINT. Set `RESLOPE_PACKAGE_WORKER=off` on an API serving alongside a predecessor worker.

`GET /healthz` is a liveness check at the listener root. `GET /readyz` checks PostgreSQL connectivity and returns 503 if the API cannot serve database-backed requests. Mount the application routes with `RESLOPE_BASE_PATH` and set `RESLOPE_PUBLIC_URL` to the matching public URL to use a subpath.

[The address list](../../docs/API.md) says which addresses are public and how versions work. The most used ones:

| Method | Path | Operation |
| --- | --- | --- |
| GET | `/api/v1/instance` | Public display name, sign-in options, release and features |
| GET | `/api/v1/feed` | Authorized account directory with filters and zero-based 12-item pages |
| GET | `/api/v1/explore` | Public directory with search, sorting and pagination |
| POST | `/api/v1/publications` | Publish content and apply requested metadata and main-link access |
| GET, POST | `/api/v1/artifacts` | Public directory, or create an artifact with the existing JSON/multipart wire format |
| GET, PATCH, DELETE | `/api/v1/artifacts/:slug` | Read, rename or delete the artifact with the caller's permissions. `?view=metadata` returns the fields used by the web reader. |
| GET | `/api/preview/:slug/*` | Read a sandboxed preview and its assets, including media ranges and version-pinned content |
| GET | `/api/v1/artifacts/:slug/download`, `/api/v1/artifacts/:slug/export` | Download the original package or export a version as ZIP with source access |
| GET | `/api/v1/artifacts/:slug/data`, `/api/v1/artifacts/:slug/data/export` | Describe visible collections or download filtered data with manager access |
| GET, POST | `/api/v1/artifacts/:slug/data/snapshots`, `/api/v1/artifacts/:slug/data/restore` | List retained generations and restore an earlier snapshot with manager access |
| POST | `/api/v1/artifacts/:slug/data/read`, `/api/v1/artifacts/:slug/data/write` | Read or query visible documents, or commit guarded document mutations |
| POST | `/api/v1/artifacts/:slug/fork`, `/api/v1/artifacts/:slug/rollback` | Copy the artifact or restore a historical version |
| GET, PUT, DELETE | `/api/v1/artifacts/:slug/official` | Inspect, set or clear the official version |
| GET | `/api/v1/artifacts/:slug/text`, `/api/v1/search`, `/api/v1/tags` | Read text, search the directory or list tags |
| GET, POST | `/api/v1/artifacts/:slug/shares` | List or create independent share links. PATCH or DELETE a link by its share ID. |
| GET, POST | `/api/v1/artifacts/:slug/versions` | Read version history or replace content |
| POST | `/api/v1/artifacts/:slug/edit` | Update one file with optimistic locking |
| GET, PUT | `/api/v1/artifacts/:slug/sharing`, `/api/v1/artifacts/:slug/tags`, `/api/v1/artifacts/:slug/description` | Read or change main-link access, tags or description on that artifact |
| GET, PUT, DELETE | `/api/v1/artifacts/:slug/preview` | Read, set or clear the artifact preview |
| GET | `/api/v1/shares/:token` | Resolve a shared artifact or return the required access decision |
| POST | `/api/v1/shares/:token/unlock` | Accept a reader's passcode and issue the share cookie |
| GET | `/api/v1/auth/me` | Read the caller's identity and supported upload modes |
| GET | `/api/v1/operations/:key` | Recover the caller's saved content result by key |
| GET | `/api/auth/login` | Start browser sign-in with the configured OIDC provider |
| GET | `/api/auth/callback`, `/v1/access/auth/oauth/callback` | Finish browser sign-in and set the session cookie |
| POST | `/api/v1/auth/logout`, `/api/auth/backchannel-logout` | End the browser or identity-provider session |
| POST | `/api/v1/device/start`, `/api/v1/device/approve`, `/api/v1/device/poll` | Start, approve and redeem device authorization |
| GET | `/api/v1/oauth/authorize` | Prepare and validate the browser consent presentation |
| POST | `/oauth/decision`, `/oauth/register`, `/oauth/token`, `/oauth/revoke` | Record consent and manage OAuth clients and credentials |
| GET, POST | `/oauth/userinfo` | Read the granted identity claims |
| GET, POST | `/api/v1/uploads` | List your open uploads or open one |
| GET | `/api/v1/uploads/:versionId` | Read file receipts, archive progress, or publication status |
| PUT | `/api/v1/uploads/:versionId/files/*` | Stream a whole file |
| PUT | `/api/v1/uploads/:versionId/chunks?index=N&final=0` | Send an archive part of at most 4 MiB. Use `final=1` for the last part. |
| POST | `/api/v1/uploads/:versionId/commit` | Publish the upload |
| POST | `/api/v1/uploads/:versionId/retry` | Retry a recoverable package processing job |
| POST | `/api/v1/uploads/:versionId/handoff` | Mint or replace a shell upload ticket as the upload owner |
| PUT | `/api/v1/uploads/:versionId/handoff` | Stream the original archive with a single-use `X-Upload-Ticket` |
| POST | `/mcp` | Stateless MCP JSON transport |
| GET, DELETE | `/mcp` | 405 with `Allow: POST` |

The feed accepts a browser session or user bearer and returns 401 when there is no authenticated account. Configure the gateway to serve the login and callback paths on the same public origin as the web app. SSR forwards the request cookie and the public scheme only for the authenticated feed. Explore, instance settings, and the older `GET /api/v1/artifacts` are viewer-independent. The OpenAPI contract is generated with `bun run generate:openapi`.

For an image with the standalone production dependencies, launch `bun apps/api/dist/server.mjs` from the project root. Keep `src/content/` and `skills/reslope/` available there for MCP resources and agent documents. Include the generated `public/vendor/pdfjs/` directory for document previews. The default native archive executable is `dist-archive/reader`, built with the system C compiler and libarchive headers. `RESLOPE_ARCHIVE_READER` can point to an installed executable.

## Publication recovery

Post JSON to `/api/v1/publications` using an authenticated account or operator credential. To create content, supply one of `html`, `files` or a staged `upload_id`. For a replacement, also supply `slug` and the `expected_version` you read before editing. Include `title`, `tags`, `description`, `preview` or `visibility` as needed. A new artifact with an explicit access request starts private until that request succeeds. Omitting visibility uses the configured defaults. For a metadata-only change, send the slug and changed fields.

For a recoverable content write, send an `Idempotency-Key` header. If the connection drops, repeat the same request and key. A stale replacement returns HTTP 409 with `currentVersionId`. If a successful response includes `visibilityError`, the content version is saved. Retry the same keyed request after resolving the error. Completed fields retain their receipts, so a retry preserves any newer changes an owner made to access or preview. Older operation records can recover the content version. For records that predate field receipts, inspect current access and metadata before changing them. The MCP equivalents are `reslope_publish` and `reslope_update`, with the key in `operation_key`. OpenAPI contract (generated with `bun run generate:openapi`).

## Native OAuth clients

Discover the API audience at `/.well-known/oauth-protected-resource/api`. Use the advertised issuer and its authorization-server metadata. Start authorizing in the system browser with `response_type=code`, S256 PKCE, a registered redirect URI and `resource=<issuer>/api`. A public client can register its loopback redirect with `/oauth/register` when dynamic registration is enabled. The API resource grants `artifacts:read` when scope is omitted. Request `artifacts:write` explicitly when the client needs to modify artifacts. Exchange the code and rotate refresh credentials at `/oauth/token`. Revoke the connection at `/oauth/revoke`.

The web process renders `/oauth/authorize` using the API's validated consent response. It submits the decision to the same-origin API. Device clients continue to open `/activate` for browser approval. Existing MCP discovery keeps the `/mcp` audience. API-audience tokens are refused on MCP.

## Socket acceptance

Run `bun run --cwd apps/api test:transport` after building the API and archive reader. The shell upload test requires `curl`. The suite starts just the compiled API, binds all test ports to loopback, and starts a disposable Docker PostgreSQL 18 container. If an isolated PostgreSQL 18 server is already available, set `RESLOPE_TRANSPORT_TEST_DATABASE_URL` to its connection URL with permission to create disposable databases. The suite creates and drops a database of its own, seeds synthetic bearer identities, and uses a temporary local storage directory.

Run `bun test --timeout 120000 ./apps/api/test/identity.test.mts` after building the API to verify OAuth, loopback PKCE, device approval, account authorization and logout with PostgreSQL and a disposable OIDC provider.

Run the feed and OIDC socket checks separately with `bun run --cwd apps/api test:feed` after building the API. They use a local OIDC fixture with signed ID tokens and a disposable PostgreSQL 18 database.

To run publication recovery against both protocol clients and the installed CLI, install the CLI build dependencies and run the two acceptance files from the repository root after building the API and native archive reader. The CLI test packs the local CLI tarball, installs it in a temporary directory and executes its published binary.

```sh
bun install --cwd cli
bun test --timeout 120000 ./apps/api/test/publication.test.mts ./apps/api/test/packed-publication.mts
```
