# Reslope web app

The web app renders the library, reader and account pages. For the full application, follow the [installation guide](../../README.md). To test server rendering in isolation, run the following commands from the repository root with Node.js 24. The test starts a disposable API.

```sh
npm ci
npm run build -w @reslope/web
npm run test:ssr -w @reslope/web
```

## Start against a running API

Export `RESLOPE_API_BASE_URL` with the base URL of a reachable server that implements `GET /api/v1/instance`, `GET /api/v1/feed`, and `GET /api/v1/explore`. For example, if the API serves that route at `https://api.example.net/artifacts/api/v1/instance`, use `https://api.example.net/artifacts` as the base URL.

```sh
scripts/deploy/doctor.sh --standalone-web
PORT=4310 npm run start -w @reslope/web
```

| Setting | Web behavior |
| --- | --- |
| `RESLOPE_API_BASE_URL` | Required server-side HTTP(S) URL for the API deployment. Include the API's mount path when the upstream is prefixed. Web resolves the API routes against this URL. Use a URL without credentials, a query, or a fragment. |
| `RESLOPE_BASE_PATH` | Optional browser mount, e.g. `/team/artifacts`. Defaults to root. Pass the mounted request path through to the server. |
| `RESLOPE_PUBLIC_URL` | Public canonical HTTP(S) URL, including the mount path. Set this behind a gateway. Without it, canonical URLs use HTTP and the request host. |
| `RESLOPE_INDEXING` | Set `off` to send `X-Robots-Tag: noindex, nofollow` on shell pages. |
| `RESLOPE_HSTS` | HTTPS shell pages send `Strict-Transport-Security: max-age=31536000` by default. Set a custom header value or use `off` when the gateway sets its own. Have the gateway overwrite `X-Forwarded-Proto` with the public request scheme. |
| `RESLOPE_REDIRECT_HOSTS` | Optional comma-separated retired hostnames. The web listener redirects their browser pages to the configured `RESLOPE_PUBLIC_URL`, preserving the path and query. Forward the public Host header if the gateway delegates this redirect to the web listener. |
| `HOST` and `PORT` | Default to `127.0.0.1` and `4300`. Set the host to `0.0.0.0` when binding inside a container. |

The listener answers `GET /healthz` at its root, independent of the application mount. Probe a mounted page through the gateway for end-to-end readiness.

The runtime entry is `apps/web/server.mjs`. Package it with `apps/web/dist/server/entry.server.js` and the full `apps/web/dist/client/` directory, including its `.vite/manifest.json`. The SSR bundle uses React, React DOM, React Router and marked at runtime. Vite builds the bundles. The build works at any supported mount.

Route `/`, `/explore`, `/me`, `/c/*`, `/for-agents`, `/for-agents/reference`, `/oauth/authorize`, `/activate`, `/publish`, `/s/*`, `/v/*`, and `/_web/assets/*` to web with the configured prefix. Route mounted `/api/*` and `/oauth/decision` to the API on the same public origin. Forward the request's `Accept` header on page routes. Document requests receive HTML, and hydrated React Router requests use `application/vnd.reslope.shell+json` on the same routes. The asset namespace serves hashed browser scripts and styles. Web returns 404 for an unknown shell route and 502 when a required API operation fails.

## Browser verification

```sh
E2E_CHROME=/usr/bin/chromium npm run test:browser -w @reslope/web
```

Use `E2E_CHROME_NO_SANDBOX=1` for a test runner where Chrome cannot start its sandbox. The tests start listening web and fixture API instances on disposable loopback ports. Web receives only its own connection and listener settings.

## Feed and Explore

Home calls the account feed through `@reslope/client`. A feed 401 shows the sign-in affordances enabled by the instance API, and a 403 shows an access-denied page with HTTP 403. Explore and instance reads use public requests. Both initial HTML and route data responses use `Cache-Control: private, no-store`.

The web listener forwards the browser session and normalized request scheme to account feed, authorization, identity, and artifact metadata reads. The gateway must overwrite `X-Forwarded-Proto` from the public connection scheme so the API can resolve the correct session cookie behind TLS termination. The portable client sends scope, folder, and sharing filters to the feed, strips those account filters from Explore, and preserves repeated tags and zero-based pages.

## Authorization and artifact preview

The API resolves the OAuth request through `/api/v1/oauth/authorize`. The gateway must supply trusted `X-Real-IP` or `X-Forwarded-For` for OAuth rate limits, including for visitors who have yet to sign in. The consent page submits the API-issued request ID to `/oauth/decision` as a native form. Device activation resolves the current browser account through `/api/auth/me` and sends the entered code to `/api/device/approve`. Keep both write routes on the browser's public origin so the API can verify the request origin.

The artifact page requests metadata from `/api/sites/:slug?view=metadata` and embeds the authorized version through `/api/preview/:slug/`. Forward preview requests, their query parameters and their cookie headers to the API. The sandboxed iframe uses an opaque origin, and the API checks the read grant when serving preview bytes.

## Publish HTML

Signed-in users can publish from Home or `/publish`. The form sends HTML and the chosen access level to the mounted `/api/v1/publications` endpoint. A successful publication opens `/s/:slug`. If the API saves the version but cannot apply a setting, the form links to the saved artifact and retries that publication with the same request and idempotency key. Keep the page open while retrying.

## Shared links

`/v/:token` uses the API's `/api/shares/:token` decision for the selected version and renders only the authorized preview. Route `/api/shares/:token/unlock` to the same-origin API so the native form can establish a reader cookie. The gateway should preserve the browser's `User-Agent` and speculative-load headers, and set trusted client addresses for share view counts. Share responses use `private, no-store` and `noindex, nofollow`. Public share cards may include artifact metadata. Protected cards use generic text even after the reader gains access.
