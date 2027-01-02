# Sites

An artifact can be a website on its own host name, such as `https://www.example.com/`. Visitors get plain
pages without the reader and without a sandbox. Agents can do everything here through MCP, the CLI or HTTP,
and no step needs a browser.

Sites is off until the operator sets `RESLOPE_SITES=on`. See [SELFHOST.md](../SELFHOST.md#sites) for the
server, its domains and its certificates.

## Give an agent access

An ordinary token cannot run a site. The agent needs its own token with scopes, called a grant. Only your
**management credential** can create one, and no agent token, administrator or operator token can get yours.

1. Get the management credential. Either one works, and it lasts 90 days:
   - On a server with one account: `reslope-server grants bootstrap --user you@example.com --out <file>` in
     the API container.
   - With your sign-in provider: `reslope grants credential create <file>`, where the file holds an identity
     token for the audience `RESLOPE_MANAGEMENT_OIDC_AUDIENCE`. Over MCP, send that token as the bearer token.
2. Create the grant with it:

```sh
RESLOPE_TOKEN=$(cat management) reslope grants create --name "Blog agent" \
  --scopes sites:write,sites:publish,sites:bind,sites:unsandbox \
  --allow-create --hostnames www.example.com,example.com --out agent-token
```

The agent uses that token with MCP (`Authorization: Bearer rsg_…`), with `RESLOPE_TOKEN` or over HTTP.
`reslope grants connect` gives the same rights to an MCP connection that signed in with OAuth.

| Scope | Lets the agent |
| --- | --- |
| `sites:write` | Create sites, upload versions, save records and media, submit for review |
| `sites:publish` | Publish, schedule, roll back, change the audience, unpublish |
| `sites:bind` | Connect and disconnect the host names of the grant |
| `sites:unsandbox` | Switch a host name or a public share on |
| `sites:preview` | Create private previews |
| `sites:review` | Approve what another credential made |
| `domains:admin` | Manage the domains of the server. Its options `unlockHostnameReuse`, `trustLocal` and `configurePolicy` are off unless you name them |
| `plugins:admin` | Install and configure plugins |
| `tenants:admin` | Run the workspaces of Reslope Cloud |

The last three need a person who administers the server. A grant names its artifacts and host names, ends after
30 days unless you choose up to 90, and has limits on how often it may publish and bind. Revoking it
(`reslope grants revoke <id>`) works from the next request. `reslope grants recover` shows what the grant
published, and `--apply` takes it back. The grant of a connected app also ends when you disconnect the app.

## Put a site online

```sh
reslope sites create ./site --title "My blog"             # prints the artifact and its version
reslope sites publish <slug> --version-id <version> --audience public
reslope sites bind <slug> --hostname www.example.com --enable <version>
```

The domain must be verified first. An administrator adds it once with `reslope admin domains add --domain
example.com --include-subdomains`, sets the DNS record that the answer shows, and runs `reslope admin domains verify
example.com`. The answer of `bind` says whether DNS and the certificate are ready, and warns when the site
shares a registrable domain with the app.

- **A site is served only while** its main link is `public` or `anyone`, it has an official version and that
  exact version was switched on. Everything else answers `404`.
- **Uploads change nothing** for visitors until `sites publish`. `--expected-revision` refuses a publish when
  somebody else was faster.
- **Take it offline:** `reslope sites unpublish <slug>`, or `reslope sites disable <slug> <host>` for one name.
- **Go back:** `reslope sites history <slug>` and `reslope sites rollback <slug> --version-id <version>`.
- **Move the site to another name:** bind the new one with `--canonical`, then `reslope sites unbind <slug> <old> --redirect`.
  Only the owner or a credential of theirs can leave a redirect. A new owner of the artifact gets none of the earlier ones.
- **Suspending a domain** with `reslope admin domains suspend` takes every host name that it covers offline, also names with an entry
  of their own. It stays suspended until somebody restores it.
- A host name that served one artifact is never given to another one. An administrator can allow it
  with `reslope admin domains unlock-reuse`.

MCP has two tools, `reslope_sites_read` and `reslope_sites_write`. Call the first with
`{"operation": "describe"}` for the list and `{"operation": "describe", "arguments": {"name": "host_bind"}}`
for the fields of one operation. [API.md](API.md#sites) has the HTTP address and the command of each.

## Files and rules

Files below `public/` are served as they are: `public/about.html` at `/about`, `public/index.html` at `/`.
Everything else in the version stays private. `reslope.site.json` in the top folder adds routes, records and
settings. Without it the files below `public/` are the whole site.

```json
{
  "$schema": "https://reslope.dev/schemas/reslope.site.v1.json",
  "schemaVersion": 1,
  "site": { "name": "Example", "canonicalHost": "www.example.com", "language": "en" },
  "collections": {
    "posts": {
      "public": true,
      "publicFields": ["slug", "title", "description", "body", "image", "tags", "publishedAt"],
      "fields": {
        "slug": { "type": "slug", "required": true },
        "title": { "type": "string", "required": true, "maxLength": 120 },
        "description": { "type": "string" },
        "body": { "type": "markdown", "required": true },
        "image": { "type": "asset" },
        "tags": { "type": "strings" },
        "notes": { "type": "string", "description": "Only for the people who write" }
      }
    }
  },
  "routes": [
    { "path": "/blog", "template": "templates/list.html", "collection": "posts",
      "orderBy": ["publishedAt", "desc"], "pagination": { "pageSize": 20 } },
    { "path": "/blog/:slug", "template": "templates/article.html", "collection": "posts",
      "lookup": "slug", "schemaType": "BlogPosting" },
    { "path": "/blog/tags/:tag", "template": "templates/list.html", "collection": "posts",
      "filter": { "field": "tags", "op": "array-contains", "value": ":tag" } },
    { "path": "/assets/*", "dir": "public/assets", "cache": "immutable" }
  ],
  "redirects": [{ "from": "/old-post", "to": "/blog/new-post" }],
  "gone": ["/spring-sale"],
  "seo": { "rss": [{ "path": "/rss.xml", "collection": "posts" }] },
  "notFound": { "template": "templates/404.html" },
  "csp": { "connect-src": ["'self'", "https://api.example.com"] }
}
```

`reslope sites schema` prints every field. `reslope sites validate <slug>` checks a version, and so do the
upload, the publication and the activation. Addresses that Reslope itself uses, such as `/healthz`, are refused.

Every page gets a strict `Content-Security-Policy`. The `csp` field can open what the page needs, but never
inline scripts. `"inlineStyles": "hashes"` allows the styles written into a page.

### Rules reference for version 1

Put one JSON object in `reslope.site.json` at the root of the version. The file can be up to 1 MiB.
Set `schemaVersion` to `1`. The optional `$schema` points editors to the
[JSON Schema](../packages/sites/schemas/reslope.site.v1.json). Unknown keys fail validation.
The schema describes the fields. The server also checks the files, route conflicts and redirects.

| Field | How to use it |
| --- | --- |
| `site` | Set `name`, `description`, `image` and `canonicalHost` for links and metadata. Use a lowercase host without a port. `trailingSlash` defaults to `never`. Choose `always` or `ignore`, or keep selected paths with `preserveTrailingSlash`. Set `language` for one language or `locales` with `default`, `others` and an optional `fallback`. |
| `static` | `root` defaults to `public` and `index` to `index.html`. Keep private files and templates outside the static root. |
| `routes` | Give each path exactly one `file`, `template` or `dir`. Use `:name` for one path segment and a final `*` for the rest. For a collection, use `lookup` for one record or `filter`, `orderBy` and `pagination.pageSize` (1–100) for a list. |
| `collections` | Declare `fields` by name and type. Each collection starts private. Set `public` and list `publicFields` explicitly. The optional `json` path exposes only published public fields. |
| `redirects`, `redirectHosts` | Map `from` to `to`. The default status is 301. Alternatives are 302, 307 and 308. List allowed external target hosts in `redirectHosts`. |
| `gone`, `notFound` | List retired paths in `gone` for a 410. Supply a `file` or `template` in `notFound` for a custom 404. |
| `headers`, `csp`, `inlineStyles` | Set `Referrer-Policy`, `X-Frame-Options` or `Permissions-Policy`. Give each CSP directive an array of sources. Workers stay disabled. Inline styles default to `off`. |
| `cache` | Set `html`, `assets` and `feeds` in seconds. Defaults are 0, 300 and 0. Use route-level `"cache": "immutable"` only for files whose URL changes with their contents. |
| `seo`, `indexing` | Reslope generates the sitemap and robots file. A conflicting file fails validation by default. Set `seo.staticFiles` to `replace` to generate over it or `static` to keep it. Add feeds under `seo.rss` with a path and collection. Use `indexing.noindex` for paths to omit from search. |
| `plugins` | List up to ten plugins enabled on the instance in the order they should run. |

## Templates

Templates use [Liquid](https://liquidjs.com). They cannot read other files, reach the network or run code.

```html
<!doctype html>
<html lang="{{ page.lang }}">
<head>{{ seo }}<link rel="stylesheet" href="/style.css"></head>
<body>
  <h1>{{ record.title }}</h1>
  {{ record.image | picture: "100vw", "eager" }}
  {{ record.body | markdown }}
</body>
</html>
```

| Value | Holds |
| --- | --- |
| `record` | The record of a `lookup` route, with its public fields and `url` |
| `records`, `pagination` | The records of a list, and `page`, `pages`, `total`, `previous`, `next` |
| `collections.<name>` | Up to 100 published records of any public collection |
| `page`, `site`, `params` | The address, title and language of the page, the name and languages of the site, and the named parts of the path |
| `seo` | The title, description, canonical address, `hreflang`, social cards and JSON-LD. Put it into `<head>` |

- **Tags:** `if`, `unless`, `case`, `for`, `assign`, `render`, `raw`, `comment`.
- **Filters of Reslope:** `markdown`, `picture`, `media`, `media_url`, `json`, `url_encode`. Of Liquid: `date`,
  `default`, `where`, `sort`, `join`, `truncate`, `replace` and the others for text, numbers and lists.
- **Every value is escaped** for the place where it stands. It can stand in text, in quoted attributes and in
  `<script type="application/json">`, and nowhere that it could become code.
- **Limits:** 256 KB for a template, 1 MB with its parts, 2 seconds, 20,000 turns of loops and 5 MB for a page. A page,
  rules file or plugin that computes for more than 5 seconds is stopped. Visitors of that address get `503` for a minute.
- **Large sites:** up to 3,000 routes, with each language counted, and addresses of up to 1,000 characters.

The server adds `/sitemap.xml` and `/robots.txt`, and merges the canonical address and social cards into static
pages. A route with `"preserveHead": true` keeps its head. With `site.locales`, a route with
`"locales": true` exists in each language: `/blog` and `/de/blog`.

## Records

When a declared collection already holds Artifact Data, Reslope checks the documents against the
collection fields and imports them as PostgreSQL drafts on adoption. This can happen on the first
write, before a site goes live. If the answer is `documents_do_not_fit`, correct the listed documents
and retry. The failed import leaves the original data in place. Other collections stay in SQLite.
Check the drafts and their public fields before you publish them. Turning Sites off does not copy
subsequent record changes back to SQLite.

Records are the articles, showcases and other content that changes without a new version.

```sh
reslope sites records create <slug> posts --id hello --data '{"slug":"hello","title":"Hello","body":"# Hi"}' --publish
reslope sites records save <slug> posts hello --data '{"title":"Hello again"}'      # a draft
reslope sites records publish <slug> posts hello --revision <revision> --publish-at 2027-02-01T09:00:00Z
```

- Visitors see only the published revision, and of it only the `publicFields`. The ID, the slug, the language and the dates of a published
  record are always public. A link to an older version of the site shows no field that became private since.
- Every save is a revision. `records history`, `records restore` and `records rollback` go back.
- When a published slug changes, `--redirect-old-slug` sends the old address to the new one.
- `--translation-of` links the same record in several languages. Visitors see a changed link after the next publication.
- **Pictures and documents:** `reslope sites media upload <slug> photo.jpg --alt "Our office"` returns an ID for
  an `asset` field, or for the address of a picture in Markdown. Pictures lose their metadata for visitors and get smaller sizes. An
  SVG needs a `viewBox`, or a width and a height. A `data:` picture in a record is refused.
  Alternative text cannot change while the site needs approvals, because it is public at once. Upload the picture again instead.
- **Everything at once:** `reslope sites content export` and `content import` move records and media between sites.
  A copy of an artifact does not take its records along.
- **Another CMS:** `reslope sites imports set` reads a JSON API, once or every 5 minutes or more, and saves drafts.
  Lists show the address without the values after `?`, which can hold a key.
  A [live artifact](LIVE-ARTIFACTS.md) connector that writes to a collection of the site saves drafts too.

## Before it is public

- **Previews:** `reslope sites previews create <slug>` opens a private page of a version or of drafts, for a
  limited time. With `RESLOPE_SITES_PREVIEW_DOMAIN` it has its own address, otherwise it opens in the reader.
- **Comments on records:** `reslope sites comments create`, for people and agents who work on the site.
- **Reviews are optional.** After `reslope sites policy set <slug> --require-review` nothing goes public until the
  owner, or another credential with `sites:review`, approves exactly that version or revision. Nobody can
  approve their own work. Sites that are already online stay online. An artifact takes the default of the server when it first goes
  online, and keeps it when that default changes.

## Shared pages without the reader

A public artifact can also have a short address of its own, where the page runs as a normal page instead of inside
the sandbox of the reader. It needs `RESLOPE_PUBLIC_SHARE_DOMAIN` on the server, and it is off until the owner
or an agent with `sites:unsandbox` asks for one exact version:

```sh
reslope sites shares list <slug>                          # the main link, other links and their addresses
reslope sites shares enable <slug> --version-id <version>   # https://k3v…q2a.<share domain>/
reslope sites shares disable <slug> <share>
```

- **The main link** shows the official version and follows it when you publish another one.
- **Another link** must be fixed to one version. `reslope sites shares create-link <slug> --version-id <version>`
  makes one, which needs `sites:publish`, and `shares enable … --link <link>` opens it. Fixing the link to
  another version closes the address, and opening it again gives a new one.
- **An address is never used twice.** It answers `404` from the next request after the link is revoked, expires or
  becomes private, and after a takedown.
- **Visitors without an account** who open the usual link go to the short address. People who signed in stay in
  the reader, with its comments and versions.
- **Only HTML pages** can have an address. There are no comments, sign-in or `window.reslope` on it. When the link
  allows comments, a small bar leads to the reader. Search engines see only artifacts that are `public`.

## Move an existing website here

An agent can do all of this, with a token for the host names of the website. Nothing changes for visitors until the DNS does.

1. **List what the website has:** `reslope sites compare <slug> --source https://www.example.com` follows its sitemap and
   links. Keep the list. Addresses that only scripts open are not in it, so add them from the files of the website.
2. **Make the site** with the same files below `public/`, and leave out `sitemap.xml` and `robots.txt`, which the server writes.
3. **Bind every name.** Switch on a staging name first: `reslope sites bind <slug> --hostname staging.example.com --staging --enable <version>`.
4. **Compare:** `reslope sites compare <slug> --source https://www.example.com --hostname staging.example.com --paths /,/about`.
   It compares the status, type, redirect, title, description, canonical address and content of up to 500 addresses at once.
   Repeat it with the addresses in `left`. An account compares one site at a time.
5. **Prepare the real names:** `reslope sites enable`, then `reslope admin domains issue-certificate <host>`. Compare again with
   the real name. This asks the web server in front directly, so it works while visitors still reach the old website.
6. **Move the DNS** once nothing differs. `reslope sites list` shows `live` when visitors arrive here.
7. **Go back** by pointing the DNS at the old website again. Keep it until the new one has run for a while.

## The icon in the browser tab

Each address of a site answers `/favicon.ico`. The first of these that exists is shown:

1. **The setting:** `reslope sites icon set <slug> icon.svg` takes a PNG, SVG, WebP or JPEG file of up to 2 MB and
   counts at once, without a new version. It replaces the `<link rel="icon">` of every page except those with
   `"preserveHead": true`. `icon remove` takes it back, and `icon show` says which icon is used. It needs
   `sites:publish`, and it is refused while the site needs approvals.
2. **The version:** an icon that a page links, a file `public/favicon.ico`, or the `icon` in
   [`reslope.json`](RESLOPE-JSON.md). That picture can stand outside `public/`.
3. **The server:** the icon of the Reslope server that serves the site.

An `apple-touch-icon` stays as the page has it. An ordinary artifact on a [short address](#shared-pages-without-the-reader)
keeps the icon that its page links.

## Webhooks

`reslope sites webhooks create <slug> --url https://example.com/hook --events site.published,record.published`
shows a secret once. Each message is a `POST` with JSON and these headers:

- `Reslope-Event` and `Reslope-Delivery`, an ID that stays the same when a message is sent again.
- `Reslope-Signature: t=<seconds>,v1=<hex>`, the HMAC-SHA256 of `<seconds>.<body>` with the whole secret.

Compare the signature in constant time, and refuse one older than 5 minutes. A message that does not get a
2xx answer is sent 8 times within two days, and then the webhook is turned off.

## Plugins

An administrator can install plugins, which run in a sandbox without access to files, the network or the
database. They get only what their manifest asks for and the administrator allows.

```js
export const plugin = {
  api: 1, name: "reading-time", version: "1.0.0", description: "Adds the reading time to articles", render: true,
};
export const render = ({ html }) =>
  html.replace("<!--time-->", Math.ceil(html.split(/\s+/).length / 200) + " min read");
```

| Export | Runs |
| --- | --- |
| `route({ path, query, site, settings })` | For an address in `routes` that the site does not have. Returns `{ type, body }` or `null` |
| `render({ path, html, site, settings })` | For each page. Returns the new HTML. The server keeps its headers and canonical address |
| `validate({ type, value, settings })` | For a `custom` field of a record, before it is saved |
| `event({ type, data, artifact, settings })` | After a change, with up to 30 seconds |

`capabilities` can name `files`, `records` and the host names for `network`. The functions are `reslope.file(path)`,
`reslope.records(query)` and, in `event`, `reslope.request(url, options)`. A plugin has 16 MB of memory and 300 ms for
a page. Install one with `reslope admin plugins install plugin.js`, allow it with `plugins enable`, and name it
in the field `plugins` of the site.

## What a server keeps

Every change and every refused attempt is in the audit log: `reslope sites audit --slug <slug>`. The owner also
gets a notification for grants, publications and host names. Backups hold records, media and grants with
the rest of the database and `/data`.
