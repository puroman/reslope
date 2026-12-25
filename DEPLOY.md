# Deploy Reslope for a team

This guide is for several replicas with your own PostgreSQL, an S3 bucket and sign-in. For one machine, use [SELFHOST.md](SELFHOST.md), which also explains administration, retention and the other settings.

## 1. Prepare

### 1.1 PostgreSQL

```sql
CREATE ROLE reslope LOGIN PASSWORD '<random password>';
CREATE DATABASE reslope OWNER reslope;
```

The role must be allowed to create tables, because the first start creates them. There is no separate command.

Each API process opens up to `RESLOPE_DB_POOL_SIZE` connections (8, at least 4) and one more to listen for changes. During an update, old and new processes run together, so two of them need 18.

### 1.2 Object storage

Create a **new, private bucket** for this installation alone. Clean-up treats every file that Reslope does not know as unused.

The credentials need to read, write, copy, delete and **list** objects: `GetObject`, `PutObject`, `DeleteObject` and `ListBucket`. Keys that can only read and write objects are not enough, and the first upload fails.

People download whole versions straight from the bucket, so their browsers must be able to reach `RESLOPE_S3_ENDPOINT`.

### 1.3 Register the OIDC application at the IdP

An installation uses one identity provider. Register a web application there with this redirect address, exactly:

```
<RESLOPE_PUBLIC_URL>/api/auth/callback
```

Reslope finds everything else through the issuer address. If the redirect address is missing at the provider, sign-in stops on the provider's page and Reslope logs nothing.

Domain restrictions and `RESLOPE_ADMIN_EMAILS` require `email` and `email_verified: true` (a boolean) in the ID token. For selected guests, set `RESLOPE_ALLOWED_EMAIL_DOMAINS` and `RESLOPE_SIGN_IN_POLICY=restricted` before adding guest addresses or domains. With [guest lists alone](SELFHOST.md#sign-in), anyone can sign in as a member by default.

**Google**

1. In the [Google Cloud console](https://console.cloud.google.com/apis/credentials), choose **Create credentials → OAuth client ID → Web application**.
2. Add the redirect address. For a trial, `http://localhost:4300/api/auth/callback` works too.
3. If asked, set up the consent screen. **Internal** admits only your Google Workspace. **External** admits every Google account, so also set `RESLOPE_ALLOWED_EMAIL_DOMAINS`.
4. Use `https://accounts.google.com` as `RESLOPE_OIDC_ISSUER`, with the client ID and secret.

**Other providers**, such as Keycloak, Authentik, Okta, Auth0, Logto or Microsoft Entra ID, work the same way. Use the issuer exactly as the provider publishes it. For Entra ID, that is the address of your tenant, not `common`.

## 2. Settings

```bash
RESLOPE_PUBLIC_URL=https://artifacts.example.net
RESLOPE_CREATE_POLICY=login
RESLOPE_DATABASE_URL=postgres://reslope:<password>@<host>:5432/reslope?sslmode=require

RESLOPE_S3_ENDPOINT=https://s3.example.com
RESLOPE_S3_BUCKET=<bucket>
RESLOPE_S3_ACCESS_KEY_ID=<key id>
RESLOPE_S3_SECRET_ACCESS_KEY=<secret>
RESLOPE_S3_REGION=<region>
RESLOPE_S3_FORCE_PATH_STYLE=false      # true for MinIO

RESLOPE_OIDC_ISSUER=https://idp.example.net
RESLOPE_OIDC_CLIENT_ID=<client id>
RESLOPE_OIDC_CLIENT_SECRET=<client secret>
```

[`.env.example`](.env.example) explains all settings. A change needs a restart. A misspelled name counts as not set, and without `RESLOPE_S3_BUCKET` files go to the local disk, so check the [storage](#4-check) after the first start.

### Card pictures and office documents

Pictures on library cards and previews of office files both come from Gotenberg. Without it, every card loads the live page, which makes the library slow. For pictures alone, use the `gotenberg/gotenberg:8-chromium` image with the options in [`compose/pictures.yml`](compose/pictures.yml), and set `RESLOPE_OFFICE_PREVIEWS=off`. Give it at least 400 MB if the server has no swap.

For previews of office files, run [Gotenberg](https://gotenberg.dev) where only the API can reach it, and set `RESLOPE_GOTENBERG_URL`. Without it, or when a conversion fails, people get a page to download the file. PDF files do not need it. That page shows the reason:

| Reason | What to do |
| --- | --- |
| "Timed out waiting in the conversion queue" or "The conversion queue is full" | Raise `RESLOPE_CONVERT_CONCURRENCY` (2 per replica) |
| "Waiting in the conversion queue used up the time budget" or "Conversion timed out" | Raise `RESLOPE_CONVERT_TIMEOUT_MS` (60000, which includes waiting) or find out why Gotenberg is slow |
| "Conversion failed" or "Conversion service unreachable" | Read Gotenberg's log |

## 3. Start

Use the API and web images of the same version. Build them with `docker build --target api .` and `docker build --target web .`.

| Part | Setup |
| --- | --- |
| API | Port 4301, health check `/readyz`. Gets all the settings above. |
| Web | Port 4300, health check `/healthz`. Needs `RESLOPE_PUBLIC_URL`, `RESLOPE_BASE_PATH` if used, and `RESLOPE_API_BASE_URL` with the internal address of the API. |
| Gateway | The only public part. Use the routes in [`deploy/routes.caddy`](deploy/routes.caddy). Allow request bodies of at least `RESLOPE_MAX_BYTES` (300 MiB), and pass on the visitor's address. |
| Package worker | `RESLOPE_PACKAGE_WORKER=on` on one API replica and `off` on the others |
| `/data` | Do not mount a shared volume. The folder must be writable for user 1001 but stays empty. |
| Memory | Each API replica keeps up to 128 MiB of files in memory (`RESLOPE_S3_CACHE_BYTES`) |

Start with one replica of each and go through the checks below. Sessions are in the database, so replicas need no sticky sessions.

## 4. Check

1. **Storage.** Publish something. The bucket gets objects under `sites/`, and `/data` has no `sites` folder.
2. **Sign-in.** Sign in and out. If you return without being signed in, `RESLOPE_PUBLIC_URL` differs from the address in the browser.
3. **Access.** Open a private artifact in a browser where you are not signed in. It must not open.
4. **Agents.** `curl -sS https://your-server/for-agents.md | grep -m1 'Base URL'` shows your own address. Then [connect one](docs/MCP.md).
5. **Replicas.** Add replicas and request the same public artifact 20 times. Every answer must be `200`. A mix with `404` means that a replica runs another version or uses its local disk.

   ```bash
   for i in $(seq 20); do curl -s -o /dev/null -w '%{http_code} ' https://your-server/s/SLUG; done; echo
   ```

## 5. Operate

- **Back up** the database and the bucket together. One without the other cannot be used.
- **Clean up** files that no version uses with [`reslope admin maintenance run reconcile`](SELFHOST.md#maintenance), first with `--dry-run`, or with `POST /api/v1/admin/reconcile?dryRun=1` and the operator token. Without `dryRun` it deletes them and adds an entry to the administrator log.
- **Rate limits** are counted in each process, so more replicas allow more in total.
