# Security

## Reporting a vulnerability

Report vulnerabilities privately to the repository maintainers. Include the version you tested and the steps to reproduce the problem. Leave out credentials and personal data.

## Threat model

Reslope shows HTML that somebody uploaded to other people. We assume that the uploader is hostile, and that opening a link must not harm the visitor or the server.

### Uploaded pages

- A page runs in a sandboxed frame without `allow-same-origin`, and its response carries the same `Content-Security-Policy: sandbox`. It cannot read the app's cookies, storage or page, even when it is opened directly.
- It never receives a session, a share token or an edit token. Its files are served under a short-lived key for one version. See [previews](docs/RBAC.md#previews).
- What it may do through the app, such as reading data or suggesting a download, goes through a fixed set of messages that the app checks. See [the page runtime](docs/ARTIFACT-RUNTIME.md).
- `RESLOPE_CSP_CONNECT_SRC` limits connections such as `fetch` and WebSockets. Include your own origin for local fetches. Images, scripts and form submissions can still send data to other addresses.
- `Referrer-Policy: no-referrer` keeps private addresses out of the requests that pages make.

### Editing by viewers

- By default, every signed-in account that can open an artifact through its main link can change its content. Guests cannot. The change runs for the next reader, inside the same sandbox, and can read and write shared data with that reader's rights.
- If strangers can sign in to your server, set `RESLOPE_DEFAULT_VIEWER_ACCESS=view`. `make doctor` warns about this.
- Viewers cannot change capabilities, use connectors, open old versions, or manage sharing. Each edit is recorded with its author and can be rolled back. See [editing by viewers](docs/RBAC.md#editing-by-viewers).

### Uploads

- Paths with `..`, absolute paths, links and special files are refused. Every path is checked to stay inside its version.
- Size and file limits apply to every way of uploading, and to archives while they are unpacked.
- Archives are read by a separate program with limits on time and memory. Uploaded code is never run on the server.

### Requests

- A change from a browser must come from the same origin. Requests with a valid token in a header are exempt, because browsers do not send those by themselves.
- Session cookies are `HttpOnly` and `SameSite=Lax`, and have the `__Host-` prefix over HTTPS.
- Writes are rate limited by credential or address. The address comes from the proxy, so visitors must not be able to reach the gateway around it. See [reverse proxy](SELFHOST.md#behind-a-reverse-proxy).
- The server fetches addresses that others chose in a few cases: the description of an OAuth client, [connectors](docs/LIVE-ARTIFACTS.md) that an owner approved, and for [sites](docs/SITES.md) their webhooks, imports and the host names that an administrator allowed to a plugin. All of them allow only HTTPS to public addresses, follow no redirects, and limit time and size. `RESLOPE_PRIVATE_DESTINATIONS` is the operator's list of exceptions.
- Agents sign in with OAuth and PKCE. A client can return only to the addresses it registered. A person approves each client in the browser, and the approval page names it. See [MCP](docs/MCP.md#oauth).

### Sites

[Sites](docs/SITES.md) shows a page outside the sandbox, on a host name of its own. It is off until the operator sets `RESLOPE_SITES=on`.

- **No page of a site gets anything of the app.** The host name decides which server answers, before any path is read. Site hosts have no app, API, sign-in or MCP, and get no cookie. Session cookies belong to the app's host name alone, and every change from a browser also needs a token that only the app's own pages can read.
- **Only what was approved is public.** A host name serves one version, which somebody with the right to do so named exactly. It answers `404` from the next request when the audience, the version, the domain or the approval changes, and `503` when the server cannot tell.
- **Agents need a grant.** It names its rights, artifacts and host names, ends after 90 days at most, and works until it is revoked. Only the management credential of its person can create one. No agent, administrator or operator token can get that credential, and no person gets the one of somebody else.
- **Domains are proven.** An administrator adds a domain and proves it with a DNS record. Certificates are only requested for host names that a site uses.
- **Pages get a strict policy.** Inline scripts, other frames and the app as a source cannot be allowed by the rules of a site. Values in templates are escaped for their place, and Markdown loses scripts, frames and styles.
- **One site cannot stop the others.** Pages, rules and plugins run in threads that are ended after 5 seconds of work. One site never gets all of them.
- **Plugins** are code that an administrator installs. They run in an engine without files, network or database, and get only what the administrator allowed.
- **A site on the app's own domain** is in the same "site" for browsers. It can set cookies for the whole domain and send requests that carry `SameSite` cookies. Reslope refuses what such requests could do, and the person who administers the server has to allow these host names first. Use another registrable domain where you can.
- **The web servers in front must pass the original host name** and keep the API's internal port private. The Compose files of this repository do both. See [SELFHOST.md](SELFHOST.md#sites).

### Local mode

- In [local mode](docs/LOCAL-MODE.md), the server listens on `127.0.0.1` only and answers `400` unless `Host` is its exact name and port. This stops websites whose name points at your computer.
- There is one owner and no sign-in page. The app that starts the server gets a proof over a private pipe and exchanges it once for the session. No setting turns this on for a hosted server.
- The server cannot tell who holds the other end of that pipe, so it trusts the program that starts it. It stops when that program ends.
- The server refuses a database that holds any other account, because credentials of that account would still work.
- Uploaded pages stay hostile. The app's window must still keep them away from other programs on the computer, which the server cannot do.
- Other programs of the same user are not kept out. They can read the library's files and the server's memory or environment. A program that can write to the database can also add an account while the server runs, and that account's session works until the next start refuses it.

### What the database holds

| Secret | Stored as |
| --- | --- |
| Sessions, personal tokens, OAuth tokens | SHA-256 hash |
| Passcodes of share links | Hash |
| Passcode of the main link | Encrypted, with a key in the same database |
| Tokens of share links | Readable, so that owners can copy their links again |
| Agent grants, management credentials, preview links | SHA-256 hash |
| Secrets of webhooks, imports and plugins | Encrypted with `RESLOPE_SECRET_KEYS`. Without that setting, readable |
| Connector credentials | Encrypted with `RESLOPE_SECRET_KEYS`, which is not in the database |

Treat a database backup like a password. It contains working share links.

## What it does not protect against

- A page can still show false content, use a lot of processing power, open windows and offer downloads. Decide who may publish with `RESLOPE_CREATE_POLICY`, and never leave a public server at `open`.
- Anyone who has a link that is open to everyone can pass it on.
- Rate limits are counted in each process. With several replicas, the total is higher.
- Office files are sent to Gotenberg for conversion. Let only the API reach it.
- A site can do with its visitors whatever a website can: count them, ask them for data, or look like another one. Decide who may use Sites.
- Other applications on the same domain are not separated from Reslope, even under another path.

## Supported versions

Fixes land on `main` and in the latest release. Older releases are not patched.
