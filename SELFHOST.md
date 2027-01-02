# Install Reslope on one server

Docker Compose runs the API, the web app and a Caddy gateway on one machine. For several replicas, see [DEPLOY.md](DEPLOY.md). For an app that runs Reslope for one person on their own computer, see [local mode](docs/LOCAL-MODE.md).

## Requirements

- Linux with Docker 24 or later and the Compose plugin 2.24 or later.
- [Bun](https://bun.com/docs/installation) 1.5 or later on the host. `make doctor` checks the web settings even with prebuilt images.
- For public use, a domain that points at the machine.
- Access to Docker Hub and the npm registry to build the images, or a registry that already has them.

## First deployment

```bash
git clone https://github.com/puroman/reslope.git && cd reslope
install -m 600 .env.example .env
${EDITOR:-vi} .env
make build up
```

[`.env.example`](.env.example) explains every setting. Decide three before you start:

| Setting | Why it matters |
| --- | --- |
| `RESLOPE_PUBLIC_URL` | The address people use. Sign-in, tokens and links depend on it. [Changing it later](#change-the-address) takes some work. |
| `RESLOPE_CREATE_POLICY` | Who may publish: `open` (anyone), `login` (signed-in people) or `token` (only holders of the operator token). Never leave a public server at `open`. |
| `RESLOPE_DATA_PATH` and `POSTGRES_DATA_PATH` | Where files and the database are kept. The defaults are `./data` and `./pgdata`. |

The example settings are for a trial: only this machine can connect, no account is needed, and new artifacts are private.

`make up` first runs `make doctor`, which checks `.env`, Docker, ports and folders, and prints what will start. When it fills in an empty `POSTGRES_PASSWORD`, it sets `.env` to `0600` so only its owner can read and write it.

To use images from a registry, set `RESLOPE_API_IMAGE` and `RESLOPE_WEB_IMAGE` and run `make pull up` instead. `BUN_IMAGE` and `NPM_REGISTRY` point a build at mirrors.

### Check it

```bash
curl -sS -o /dev/null -w '%{http_code}\n' https://your-server/        # 200
curl -sS https://your-server/for-agents.md | grep -m1 'Base URL'      # your own address
```

Then publish an HTML file in the browser. Open its link in another browser where you are not signed in, and check that it shows only what you expect. `make doctor` shows which database and file storage are in use. `reslope admin status` shows warnings about the settings.

## Give the server its own look

Set any of these in the API environment and run `make up` to apply the changes. The web app reads the public settings from the API. You can use the same build for several installations.

| Setting | What people see |
| --- | --- |
| `RESLOPE_INSTANCE_DISPLAY_NAME` | The name of the library. The default is Reslope. |
| `RESLOPE_INSTANCE_COLOR` | An accent in `#rrggbb` form. Quote it in `.env`. The default is `#76ded3`. The palette adjusts lightness for focus rings and dark tiles. |
| `RESLOPE_INSTANCE_THEME` | `neutral` (default), `warm` or `cool` grays. People can still choose light or dark. |
| `RESLOPE_INSTANCE_MARK` | The `d` value of one filled SVG path in a 24 by 24 viewBox, up to 4000 characters. Omit the SVG tags. The default is the Reslope mark. |

For example, this library has a navy accent and warm grays in [light](docs/instance-look/library-light.png) and [dark](docs/instance-look/library-dark.png) mode.

```dotenv
RESLOPE_INSTANCE_DISPLAY_NAME=Harbor
RESLOPE_INSTANCE_COLOR="#1e3a8a"
RESLOPE_INSTANCE_THEME=warm
RESLOPE_INSTANCE_MARK="M12 1L23 21H1ZM12 8L8 17H16Z"
```

The API checks the values and the resulting contrast before it starts. If a check fails, correct the named setting or remove it to restore the default. The mark and name are public, including on installed web shortcuts.

## Choose storage and previews

| In `.env` | Result |
| --- | --- |
| `RESLOPE_DATABASE_URL` empty | A bundled PostgreSQL 18 |
| `RESLOPE_DATABASE_URL` set | Your own PostgreSQL |
| `RESLOPE_S3_BUCKET` empty | Files in `RESLOPE_DATA_PATH` |
| `RESLOPE_S3_ENDPOINT`, `_BUCKET`, `_ACCESS_KEY_ID` and `_SECRET_ACCESS_KEY` set | Files in an S3 bucket. See [what the bucket needs](DEPLOY.md#12-object-storage). |
| `RESLOPE_WITH_GOTENBERG=pictures` | Pictures on library cards, in 100 MB of memory, or 400 MB on a server without swap. The example settings choose this. |
| `RESLOPE_WITH_GOTENBERG=on` | Pictures on library cards and previews of office documents, in about 1 GB of memory |
| `RESLOPE_WITH_CADDY=on` and `RESLOPE_DOMAIN` | HTTPS with automatic certificates, on ports 80 and 443 |

### External PostgreSQL

PostgreSQL is the only supported database. Start with an empty one or a Reslope backup. Give `RESLOPE_DATABASE_URL` at most one password, either before the host or in the query string.

Choose UTF-8 encoding and a UTF-8 locale such as `C.UTF-8` when you create the database. With `LC_CTYPE` set to plain `C`, a search for `АННА` can miss `Анна` even in a UTF-8 database. Run this check in the database named by `RESLOPE_DATABASE_URL` and look for `true` (`t` in psql).

```sql
SELECT lower('АННА') = 'анна' AS cyrillic_ok;
```

With Docker Desktop, a database on the same computer is not at `127.0.0.1`. Use `host.docker.internal` in `RESLOPE_DATABASE_URL`.

### Deduplicated S3 history

`RESLOPE_S3_HISTORY=on` stores identical files of an artifact once and packs older text versions together, which saves space in the bucket. Agents and people notice nothing. Quotas still count full sizes.

- Update **every** API replica first, then turn it on and restart them. It needs Git, which the API image includes.
- The database then knows which stored object belongs to which file. Back up the database and the bucket together.
- Turning it off only stops further packing. The packed versions stay readable, but an older release without this feature cannot read them. To go back to one, restore a database and bucket backup from before the change.
- If the bucket keeps old object versions, let them expire, or the space is not freed.

## Behind a reverse proxy

Skip this if you use `RESLOPE_WITH_CADDY=on`. Otherwise forward everything to `127.0.0.1:4300`. The proxy has to pass on the visitor's address, allow large requests and not buffer responses.

Caddy:

```
artifacts.example.net {
    reverse_proxy 127.0.0.1:4300 {
        flush_interval -1
    }
}
```

Nginx:

```nginx
server {
    listen 443 ssl http2;
    server_name artifacts.example.net;
    client_max_body_size 400m;
    location / {
        proxy_pass http://127.0.0.1:4300;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 300s;
        proxy_buffering off;
    }
}
```

- Set `RESLOPE_TRUSTED_PROXIES` to the proxy's address as the gateway sees it. Without it, rate limits see one visitor for everybody.
- Do not block or cache paths that begin with a dot. Agents need `/.well-known/*`, `/oauth/*` and `/mcp`.
- Do not write the query of `/api/auth/callback` and `/api/connectors/*/callback` to access logs. It contains one-time codes.
- `RESLOPE_HSTS` changes the `Strict-Transport-Security` header, or turns it `off` if the proxy sends its own.

## Sign-in

For accounts, [configure OIDC](DEPLOY.md#13-register-the-oidc-application-at-the-idp). Domain restrictions, guest lists and `RESLOPE_ADMIN_EMAILS` need `email` and the boolean `email_verified: true` in the ID token.

| Who can sign in | Settings |
| --- | --- |
| Your organization | `RESLOPE_ALLOWED_EMAIL_DOMAINS=example.com` and `RESLOPE_SIGN_IN_POLICY=restricted`. Subdomains count too. |
| Also selected guests | Keep both settings above and add `RESLOPE_SIGN_IN_EMAILS` or `RESLOPE_SIGN_IN_DOMAINS`. |
| All verified outsiders as guests | Keep the company domains and set `RESLOPE_SIGN_IN_POLICY=open`. |

Guest lists alone leave sign-in open by default and everyone joins as a member. Sharing an artifact does not grant sign-in. See [access and permissions](docs/RBAC.md).

For workspace-only sharing by default, set `RESLOPE_DEFAULT_AUDIENCE=tenant` in a dedicated workspace. Personal and workspace defaults take precedence. In the built-in shared workspace, `tenant` falls back to `login`. That admits signed-in non-guests even if they belong to no workspace. Use `private` there and share explicitly.

Signed-in people who can open an artifact can also edit its content, unless its owner or workspace chose otherwise. Set `RESLOPE_DEFAULT_VIEWER_ACCESS=view` for a server where anyone may sign in. `RESLOPE_DEFAULT_COMMENTS=off` starts new artifacts without comments. See [editing by viewers](docs/RBAC.md#editing-by-viewers).

Visitors who already have a session at the provider are signed in automatically. That stops for a browser once its user signs out. Signing out of Reslope does not sign you out of the provider.

## Administration

`RESLOPE_ADMIN_EMAILS` names the platform administrators by sign-in address. They administer from the command line, after `reslope login --allow admin`. [The guide](docs/CLI-ADMIN.md) goes through one whole job.

- `reslope admin users`: usage, default workspace, disabling an account. That also ends its sessions and tokens.
- `reslope admin artifacts`: taking any artifact down, deleting, restoring, downloading, and who can open it. Owners can see these actions in the artifact's menu under **Administrator activity**.
- `reslope workspace`: workspaces, their members and defaults.
- `reslope admin config`: sign-in, publishing, quotas, retention and agent sign-in. A value saved here wins over `.env` and applies without a restart.
- `reslope admin status`, `reslope admin log` and `reslope admin maintenance run`: the state of the server, the administrator log and maintenance jobs.

Scripts can use `RESLOPE_PUBLISH_API_TOKEN` as a bearer token with the same rights.

### Assign an owner

An artifact without an owner was made without an account or with the operator token. Give it to an existing account with `reslope admin artifacts set-owner SLUG person@example.com`. The same from a script:

```bash
curl -X POST https://your-server/api/v1/admin/artifacts/SLUG/owner \
  -H "Authorization: Bearer $RESLOPE_PUBLISH_API_TOKEN" -H 'Content-Type: application/json' \
  -d '{"email":"person@example.com"}'
```

This never replaces an existing owner.

### Limits

If strangers can publish, set quotas. There are none by default.

| Setting | Limit |
| --- | --- |
| `RESLOPE_QUOTA_SITES_PER_USER`, `RESLOPE_QUOTA_BYTES_PER_USER` | Per account. Every version counts. |
| `RESLOPE_QUOTA_SITES_PER_ANON`, `RESLOPE_QUOTA_BYTES_PER_ANON` | Per browser without an account. Clearing cookies resets it, so also set an expiry. |
| `RESLOPE_ANON_SITE_TTL_DAYS` | Removes artifacts nobody claimed, this many days after their last change |
| `RESLOPE_ANONYMOUS_SITES=read-only` | Visitors can publish, but must sign in to edit, share or delete |
| `RESLOPE_MAX_BYTES`, `RESLOPE_MAX_FILES`, `RESLOPE_MAX_FILE_BYTES` | One version: 300 MiB, 2,000 files and 250 MiB per file |
| `RESLOPE_ARCHIVE_MAX_BYTES` | One uploaded archive: 100 MiB |
| `RESLOPE_DATA_MAX_BYTES`, `RESLOPE_DATA_MAX_DOCS` | [Data](docs/ARTIFACT-DATA.md) of one artifact: 25 MiB and 25,000 documents |
| `RESLOPE_RATE_LIMIT_BURST`, `RESLOPE_RATE_LIMIT_PER_MIN` | Writes: 20 at once and 30 per minute |

Write sizes as plain numbers of bytes. The server ignores `50MB` and uses the default. `make doctor` reports such values.

## Live artifacts

[Live artifacts](docs/LIVE-ARTIFACTS.md) fetch from outside services on a schedule. To store their credentials, the server needs a master key:

```bash
echo "RESLOPE_SECRET_KEYS=main:$(openssl rand -hex 32)" >> .env
```

The value is a list of `id:key` pairs. The first key encrypts new credentials. The others only decrypt, so to change the key, put a new one in front and keep the old one. Without the key, stored credentials cannot be read, so keep a copy apart from the database backup.

### Google Docs OAuth

1. In a Google Cloud project, enable the Google Docs API and create an OAuth client of type **Web application**.
2. Add the scope `https://www.googleapis.com/auth/documents.readonly` to the consent screen. While an external app is in **Testing**, Google ends its access after seven days.
3. Register `<RESLOPE_PUBLIC_URL>/api/connectors/google-docs/callback` as a redirect address.
4. Set `RESLOPE_GOOGLE_DOCS_CLIENT_ID`, `RESLOPE_GOOGLE_DOCS_CLIENT_SECRET` and `RESLOPE_SECRET_KEYS`, then run `make restart`.

This is separate from sign-in. If you replace the client, owners have to connect again.

### Linear OAuth

Create an OAuth application in Linear with the callback `<RESLOPE_PUBLIC_URL>/api/connectors/linear/callback`. Set `RESLOPE_LINEAR_CLIENT_ID`, `RESLOPE_LINEAR_CLIENT_SECRET` and `RESLOPE_SECRET_KEYS`.

## Everyday commands

| Command | What it does |
| --- | --- |
| `make up` | Checks the settings, then starts or applies changes |
| `make restart` | Recreates the API, web app and gateway, for example after a change in `.env` |
| `make down` | Stops everything and keeps the data |
| `make ps`, `make logs` | Status and logs |
| `make backup`, `make restore FROM=…` | See [backups](#backups) |
| `make psql` | Opens the database |
| `make upgrade` | Pulls source, builds both images locally and restarts. Back up first. |

Read the [changelog](CHANGELOG.md) before an upgrade. Breaking changes come first and each release lists its steps.

For registry upgrades, save the current image pair. Pin both `RESLOPE_API_IMAGE` and `RESLOPE_WEB_IMAGE` to the new release in `.env`, then run `make pull up`. To roll back, restore both previous pins and run `make pull up` again.

The API creates or upgrades the database when it starts, and writes a line `applied migration` to its log for each upgrade step. If a step fails, nothing is changed and the API does not start. The previous release still starts on an upgraded database, unless the changelog says otherwise. To go back to a backup from before an upgrade, restore it into an empty database.

After upgrading, reload the tabs that are still open.

## Backups

`make backup` writes a folder `backups/<timestamp>/`:

| File | Contents |
| --- | --- |
| `db.dump` | The database |
| `files.tar.gz` | The files, unless they are in S3. Protect the bucket itself with versioning or replication. |
| `manifest.txt` | The backup settings, including the S3 host without credentials or query parameters, and a SHA-256 checksum for each backup file |

- Backup needs an initialized database. For local storage, leave room in the backup folder to unpack and check the archive against the published versions.
- Backup and restore warn if a local page data snapshot differs from the size or SHA-256 recorded in the database. Both continue. Check older backups for a good copy before restoring.
- The API stays online. An attachment deleted between the database dump and the file copy can be missing from the backup.
- Run it every day and copy `backups/` to another machine. `BACKUP_DIR` chooses another folder.
- Treat a backup as a secret. It contains working share links. Only the user who runs the backup can read it (folder `0700`, files `0600`), so run your copy job as the same user or give it access.

`make restore FROM=backups/<timestamp>` replaces the database and the files with the backup. PostgreSQL has to be running. The script asks first, unless you set `FORCE=1`.

- Use the same storage type as the backup. For S3, restore the bucket separately before restoring the database. For local files, use a directory, not a symbolic link.
- Restore checks a private copy before stopping the app. Allow room for the backup in the checkout and the unpacked files beside the data directory. Extra files (except `.DS_Store`), symbolic links in the backup folder and incomplete checksums stop the restore. Older five-line manifests without checksums give a warning.
- Backup and restore share a lock. If it survives a crash, confirm neither command is running and check the interrupted operation before running `rmdir .restore-lock` from the checkout.
- Keep the staged files until recovery is complete. If stopping the app was interrupted or the database commit is uncertain, keep the app stopped. Fix the problem, run the printed retry command and confirm the backup again. If the commit succeeded but moving the files failed, the script prints a command to finish the move and start the app.
- The previous files are kept next to the data folder as `data.before-restore-<unique suffix>`. Delete them once you have checked the result.
- For an older backup, use the version that made it and an empty database. Point `RESLOPE_DATABASE_URL` at an empty external database, or follow the bundled steps below.

Editing `POSTGRES_DATA_PATH` leaves the old database running. Restore refuses a different or unverifiable mount. To switch bundled databases, run `scripts/deploy/compose.sh stop api web`, set `POSTGRES_DATA_PATH` to an empty directory, then run `scripts/deploy/compose.sh up -d --wait --force-recreate postgres` before restoring.

To move to a new machine, check out the same revision (see `git=` in `manifest.txt`). Copy the backup, `.env` and any `RESLOPE_API_ENV_FILE` securely. Check paths and database settings. Run `make doctor` and either `make build` or `make pull` for matching images. Start PostgreSQL as above or use an empty external database. Run `make restore FROM=backups/<timestamp>`, then `make up` for the gateway.

## Maintenance

About once an hour, a server that gets requests removes what has expired: deleted and unclaimed artifacts, abandoned uploads, old sign-in codes, and records past their [retention](#retention). A server without visitors does nothing until the next request. Administrators can start most of these jobs with `reslope admin maintenance run`.

**Reconcile storage** finds stored files that no version uses. Do the dry run first. Use it only if the bucket belongs to this installation alone, because files of another one look unused. Files younger than an hour are never removed.

### Retention

| What | Setting | Default |
| --- | --- | --- |
| Deleted artifacts, which can be restored until then | `RESLOPE_DELETED_RETENTION_DAYS` | 30 days |
| Audit logs | `RESLOPE_AUDIT_RETENTION_DAYS` | `0`, forever |
| Notifications | `RESLOPE_NOTIFICATION_RETENTION_DAYS`, 1 to 3650 | 90 days |
| Details of who opened an artifact | `RESLOPE_VIEW_RETENTION_DAYS`, 7 to 3650 | `0`, forever |

View counts stay correct after the details are removed. The names, addresses and browsers in them do not. Backups are not changed by any of this.

## Search and indexing

`RESLOPE_INDEXING=off` asks search engines to leave out all pages, with `X-Robots-Tag: noindex, nofollow`.

Search inside Reslope covers the text of pages, documents and data files. `RESLOPE_RETRIEVAL_TEXT_CHARS` (2,000,000 per file) and `RESLOPE_RETRIEVAL_ARTIFACT_CHARS` (8,000,000 per artifact) limit how much is indexed. By default, everybody who can open an artifact can also search its scripts and data files. `RESLOPE_RETRIEVAL_SEARCH_SOURCE_FILES=off` limits that to people who may export the source. Use the same values on every replica.

## Uploaded archives

ZIP, RAR, 7z, TAR and TAR.GZ archives are unpacked in the background by a small program with its own time and memory limits. The API image includes it. For development, build it with `sh scripts/archive/build.sh`, which needs `gcc` and the libarchive headers, and point `RESLOPE_ARCHIVE_READER` at another copy if you need to. The temporary folder needs room for the archive and its contents.

## Change the address

The same images work at the root of a domain and under a path. Set both values together:

```dotenv
RESLOPE_PUBLIC_URL=https://new.example.net/reslope
RESLOPE_BASE_PATH=/reslope
```

The path cannot start with a [name the app uses itself](config/reserved-base-paths.json).

1. Make a backup.
2. Register the new `<RESLOPE_PUBLIC_URL>/api/auth/callback` with the identity provider. Keep the same client, so that people keep their accounts. Do the same for connector callbacks.
3. Forward the new address to the gateway without changing the path. Under a path, also forward `/.well-known/*` at the root of the domain, because clients look there for `/.well-known/oauth-protected-resource/reslope/mcp`.
4. Start the new version and test sign-in, publishing, a share link and an agent.
5. Redirect the old address for people: `GET` and `HEAD` only, keeping path and query. Do not redirect `/api`, `/mcp`, `/oauth` or `/.well-known`. Keep the redirect as long as old links matter.

Everybody signs in again, and agents have to be connected to the new address. Artifacts made in a browser without an account do not follow it to a new domain, so claim them first.

Only put applications you trust on the same domain. A path does not separate them from each other in the browser.

Agents look for `/llms.txt` and `/AGENTS.md` at the root of a domain. If Reslope is the main application there but runs under a path, redirect those two files to it.

## Analytics

`RESLOPE_POSTHOG_KEY` sends usage events to PostHog. Use a project key (`phc_…`), because browsers receive it too. `RESLOPE_POSTHOG_HOST` defaults to `https://eu.i.posthog.com`.

The server reports sign-ins, opened, published, changed and deleted artifacts, comments, and API and MCP calls. An event names the artifact by ID, address, title, kind, visibility and owner. It never contains page content, comment text, passcodes or tokens. Email addresses and names are sent only for accounts in `RESLOPE_POSTHOG_IDENTIFY_DOMAINS`.

The browser reports page views of the app, not of uploaded pages, and removes queries and share tokens from addresses. `RESLOPE_POSTHOG_BROWSER=off` stops it. Do Not Track is respected everywhere, and Global Privacy Control for events from the server.

## Performance

See [the benchmarks](docs/BENCHMARKS.md) for the memory each service needs.

- `scripts/deploy/performance.sh https://your-server` times three public pages and shows whether visitors get HTTP/2. It needs a `curl` with HTTP/2.
- `RESLOPE_PERF_LOG_MS` (250) logs slower page lists and permission queries in lines that start with `[performance]`. `0` turns it off.
- Each part of a chunked upload is logged as `[upload-timing]`. The browser sees the same numbers in the `Server-Timing` header. A large `body` means slow arrival, `db` a slow database, and `cos` a slow bucket. If the total in the browser is much longer than `app`, look at the proxy or the connection.
- Files in S3 are downloaded straight from the bucket through a link that works for five minutes, so visitors' browsers must be able to reach `RESLOPE_S3_ENDPOINT`.

## Problems

| Symptom | What to do |
| --- | --- |
| `make up` fails | Run `make logs`, read the line `[api] startup failed` and correct `.env`. |
| `password authentication failed` in the log | `POSTGRES_PASSWORD` was changed after the database was created. Change it back, or run `make psql` and `ALTER ROLE reslope PASSWORD '…'`. |
| Publishing in the browser returns `401` | The policy is `token`. It is the default when `RESLOPE_PUBLISH_API_TOKEN` is set. |
| Sign-in stops on the provider's page | The callback is not registered there. Reslope logs nothing in this case. |
| A large upload returns `413` | If the answer is an HTML page, the proxy refused it. If it is JSON, raise `RESLOPE_MAX_BYTES`. |
| `/data is not a mounted volume` in the log | Files will be lost with the container. Check `RESLOPE_DATA_PATH`. |
| An agent cannot connect | See [MCP troubleshooting](docs/MCP.md#troubleshooting). |

### Sites

`RESLOPE_SITES=on` serves chosen artifacts as websites on their own host names.
[docs/SITES.md](docs/SITES.md) explains how people and agents use it. It is off
by default. The [rules for writes with a session cookie](docs/API.md#writes-with-a-session-cookie)
apply on every instance, even with Sites off.

**Upgrading from 0.6.x.** Back up the database and files before upgrading both images.
The API first applies `0012-app-approval-end` to track when app approvals expire,
then `0013-hosted-sites`. It adds the Sites tables and gives
`site.publish` to the site administrator role and roles with `site.admins.manage`.
Existing agent tokens gain no Sites scopes. `0014-site-icons` adds one more table. Check [existing collection data](docs/SITES.md#records)
before declaring collections. Keep the app URL and existing sign-in callbacks unchanged.

1. Set an HTTPS `RESLOPE_PUBLIC_URL`, and `RESLOPE_DOMAIN` to its host name.
2. Set `RESLOPE_INTERNAL_TOKEN` and `RESLOPE_SITES_ASK_TOKEN` to different values
   from `openssl rand -hex 32`.
3. Run `make doctor`, then `make up`. Each start writes the proxy configuration
   into `deploy/generated`.
4. Add a domain: `reslope admin domains add --domain example.com`, then set the DNS record
   it shows and run `reslope admin domains verify example.com`.

| Setting | Use |
| --- | --- |
| `RESLOPE_SITES_DEFAULT_DOMAIN` | Gives each site a name below this domain, without a check of ownership. Point `*.` of it at the server. |
| `RESLOPE_SITES_PREVIEW_DOMAIN` | Private previews of drafts. Needs a wildcard certificate. Empty turns previews off. |
| `RESLOPE_PUBLIC_SHARE_DOMAIN` | Short public addresses for shared artifacts, on another registrable domain than the app. Point the domain and `*.` of it at the server. It stays off until a wildcard certificate is in use, which needs `RESLOPE_DNS_PROVIDER`. |
| `RESLOPE_SITES_SAME_SITE` | `deny` keeps sites off the app's registrable domain. `allow` works only on a server with one account, and a stored choice of an administrator wins. |
| `RESLOPE_SITES_DNS_SERVERS`, `RESLOPE_SITES_ADDRESSES` | The DNS servers that answer the domain checks, and the public addresses of this server, both with commas. Empty uses the server's DNS and the addresses of `RESLOPE_DOMAIN`. |
| `RESLOPE_SITES_TLS` | Use the default `acme` for public certificates. Use `internal` only for isolated tests with a trusted local CA. |
| `RESLOPE_SITES_TLS_ADDRESS` | Where the API can read the certificates in use, `caddy:443` by default. |
| `RESLOPE_SITES_DRAFT_REVISIONS` | How many drafts of one record stay, 100 by default. Published revisions always do. |
| `RESLOPE_SITES_MEDIA_MAX_BYTES`, `RESLOPE_SITES_MEDIA_RETENTION_DAYS` | The largest picture or document of a site, 20 MiB by default, and after how many days one that nothing uses is removed, 30 by default. |
| `RESLOPE_PRIVATE_DESTINATIONS` | Host names on your own network that webhooks, imports and plugins may reach, with commas. Every other private address is refused. |
| `RESLOPE_MANAGEMENT_OIDC_AUDIENCE`, `RESLOPE_MANAGEMENT_OIDC_SCOPE` | Let an agent exchange a token of your OIDC provider for a management credential of the same person. The audience must differ from `RESLOPE_OIDC_CLIENT_ID`. |

Use other registrable domains than the app's for these three domains. Previews
stay off when theirs is the same as another one.

**Stored credentials.** Configure `RESLOPE_SECRET_KEYS` before adding webhooks or CMS imports.
Without it, Reslope stores their secrets in plain text. Keep the keys separate from backups.

**Certificates.** The bundled Caddy gets a certificate for a host name of a site at
its first visit, and asks the API first. Share and preview names need wildcard
certificates, and a name in `RESLOPE_SITES_PREISSUE` gets its certificate before its DNS points here.
Both use DNS-01, so build Caddy with the plugin of your DNS provider and set
`CADDY_IMAGE`, `RESLOPE_DNS_PROVIDER` and `RESLOPE_DNS_API_TOKEN`. Only Caddy
gets that token. Certificate logs are public, so the name of a staging host is no secret.

**More host names.** With Sites on, the bundled Caddy reads a generated file in place of `deploy/Caddyfile`.
Put site blocks that only your server has, such as redirects of other domains, into `deploy/extra.caddy`.
Git ignores that file. After a change run `make up` and restart the container `reslope-caddy`.

**Your own proxy.** Send every host name to the gateway with its `Host` header
unchanged, and hold the certificates yourself. Without public ports 80 and 443
the bundled Caddy cannot get certificates. Sites are at the root of their host
name, also when the app has a `RESLOPE_BASE_PATH`.

**Private port.** The web app and Caddy ask the API on port 4302
(`RESLOPE_INTERNAL_PORT`, `RESLOPE_INTERNAL_URL`). Never publish it. Across hosts,
use a private network or TLS. Keep query strings out of proxy logs, because the
certificate question holds `RESLOPE_SITES_ASK_TOKEN`. After changing a token,
restart the API, the web app and Caddy.

**Many customers.** `RESLOPE_CLOUD=on` is for a server whose workspaces belong to
unrelated customers. Nothing else needs it. It then
requires `RESLOPE_SITES_DEFAULT_DOMAIN` on a registrable domain of its own, never
allows sites on the domain of the app, and keeps the domains, tokens, records and
media of each workspace apart.

| Setting | Use |
| --- | --- |
| `RESLOPE_CLOUD_DOMAIN` | The app of each workspace is at its name below this domain, such as `acme.example.com`. Register only the callback of `RESLOPE_PUBLIC_URL` with your sign-in provider. |
| `RESLOPE_ABUSE_CONTACT` | The email address in `GET /api/v1/abuse-reports`, where anybody can report a site. |
| `RESLOPE_REPUTATION_URL`, `RESLOPE_REPUTATION_KEY` | A service with the protocol of Google Safe Browsing. It is asked before a host name goes online and every hour. A later match becomes a report, and an administrator decides. |

Both domains need wildcard certificates through DNS-01. Add them to the
[Public Suffix List](https://publicsuffix.org) long before the first customer, so
browsers keep the customers apart. An agent with the scope `tenants:admin` makes
and suspends workspaces, sets quotas and reads reports: see `reslope admin workspaces --help`.

The first management credential can be made on the server:
`docker compose exec api reslope-server grants bootstrap --user you@example.com --out /data/credential`.
