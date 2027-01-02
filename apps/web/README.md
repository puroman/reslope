# Reslope web app

The web app renders the library, reader and account pages. For the full application, follow the [installation guide](../../README.md). To test server rendering in isolation, run the following commands from the repository root with Bun 1.5. The test starts a disposable API.

```sh
bun install
bun run --cwd apps/web build
bun run --cwd apps/web test:ssr
```

## Start against a running API

Export `RESLOPE_API_BASE_URL` with the base URL of a reachable server that implements `GET /api/v1/instance`, `GET /api/v1/feed`, and `GET /api/v1/explore`. For example, if the API serves that route at `https://api.example.net/artifacts/api/v1/instance`, use `https://api.example.net/artifacts` as the base URL.

```sh
scripts/deploy/doctor.sh --standalone-web
PORT=4310 bun run --cwd apps/web start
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

Route `/`, `/me`, `/c/*`, `/for-agents`, `/for-agents/reference`, `/oauth/authorize`, `/activate`, `/s/*`, `/v/*`, `/launch/*`, and `/_web/assets/*` to web with the configured prefix. Route mounted `/api/*` and `/oauth/decision` to the API on the same public origin. Forward the request's `Accept` header on page routes. Document requests receive HTML, and hydrated React Router requests use `application/vnd.reslope.shell+json` on the same routes. The asset namespace serves hashed browser scripts and styles. Web returns 404 for an unknown shell route and 502 when a required API operation fails.

Forward the entire `/launch/` prefix to web, including the manifest, shortcut icons and offline worker. Keep the original host and mount path. A shortcut on a retired host will not follow a redirect to a different installation.

## Interface of the desktop app

```sh
bun run --cwd apps/web build:desktop
E2E_CHROME=/usr/bin/chromium bun run --cwd apps/web test:desktop
```

The first command writes the same screens to `apps/web/dist/desktop/`, for an app that shows them without the web server. The page loads its data from the API at its own origin with the session cookie. `vite.desktop.config.ts` lists the modules it replaces: the document, analytics, pictures of people from other hosts, the passcode forms, which a script sends, "Switch account" in the account menu, which the app answers without signing out, the logo and the button of the sidebar, which the app has in its strip, the reader's group of buttons, which are in the strip too (`src/desktop/reader-panel.ts`), and the agent guide and approvals, which open in the browser.

The app that shows `index.html` has three things to do.

- Answer page loads at the server's address with this file. That includes a reload, and share links, which open in a document of their own.
- Point the `./assets/` addresses in it at the shipped files. Their origin must allow cross-origin reads, because module scripts and fonts need that. A content policy has to allow scripts, styles, fonts and images from it. The image is the icon.
- Write the server's mount prefix, such as `/tools`, into `<meta name="reslope-base-path">`. Leave it empty at the root.

`test/migration/desktop/interface.test.mts` in the root folder does the three things above in Chromium against a real API, opens every route and fails on a request that is not for the API or a shipped file. `passcode.test.mts` beside it uses the passcode forms. Both need Docker and a built API. `test/desktop-files.test.mts` is an early warning about analytics and unknown addresses in the files.

## Install an artifact

After joining an app, open it from **Shared**. The first time you use a control, edit a field or save data, **Keep this app handy** offers **Pin** for your library and **Create shortcut** for this device. You can pin it and then create a shortcut. Dismiss the invitation to hide it for this account and app in this browser. Both actions remain in **More**.

A web shortcut opens the app with one floating button. Tap **Show artifact actions** for **Back to library** or **Exit full screen**. On returning from a screen lock, the shortcut hides the app while it checks access. If the same account still has access, the running page can resume. A different account or a revoked grant cannot resume the running page.

While you work in a joined or data-enabled app, publishing another version leaves the running page in place. Finish saving before choosing **Refresh to view**, or dismiss the notice and reopen the app later for the latest version. This holds the page in memory. A reload or a browser that discards the tab still needs the app to restore its saved draft.

Sign in, open the menu on an artifact card or **More** in the reader, and choose **Create shortcut**. Check the preview and continue to the launch page. Install from that page so the icon opens the artifact directly.

- On iPhone or iPad, use Safari → Share → Add to Home Screen. Choose **Open as Web App** when available. In Safari on Mac, choose **Add to Dock**.
- In Chrome or Edge, use **Install** when offered or the browser's install menu. Browser and device policy determine whether you can install the site, create a link or just save a bookmark. A bookmark opens the URL in a browser tab.
- Each artifact and account has a distinct web app identity on its original server and mount path. The manifest keeps a generic name and includes only bundled artwork. If you opted into a custom name, enter it when the browser lets you rename the shortcut. Some browsers keep the default.

A new standalone app may ask you to sign in separately. Use the account that created the shortcut. By default, access requires a connection and the launch page keeps no copy. Remove the icon or uninstall the web app to remove the shortcut. The artifact and sidebar pin stay as they were.

### Open a single-file app offline

In **Finish in your browser**, choose **Enable offline access** on a trusted device. Enter a unique passphrase of at least 12 characters, choose **Save offline copy** and wait for confirmation. Open that shortcut in the same browser profile. A separate installed browser profile needs its own copy. HTTPS or loopback, a service worker, IndexedDB and WebCrypto are required. The saved HTML is limited to 4 MiB. Apps that depend on external files or live data may have limited functionality.

When the network is unreachable, **Unlock offline** opens the saved version. For example, an app can resume an unfinished entry and save it pending sync. Hiding the offline page locks it. Reconnect with the original account and choose **Unlock and sync**. The app has its own encrypted drafts, separate from the regular reader. Only keyed batches can sync. **Continue without offline work** leaves those edits locked.

An offline device cannot detect a remote revocation until it reconnects. A local account change or a denied launch disables offline opening. With access restored, unlock online to recover pending work. To replace the saved version or passphrase, sync first, reopen the shortcut online, choose **Remove offline copy**, confirm deletion and create the shortcut again. Removing the icon alone can leave browser data behind. Losing the passphrase, clearing site data or browser eviction can permanently lose unsynced work.

See [browser verification steps](test/shortcuts.md) for an isolated test with two artifacts.

## Browser verification

```sh
E2E_CHROME=/usr/bin/chromium bun run --cwd apps/web test:browser
```

Use `E2E_CHROME_NO_SANDBOX=1` for a test runner where Chrome cannot start its sandbox. The tests start listening web and fixture API instances on disposable loopback ports. Web receives only its own connection and listener settings.

## Feed and the Public view

Home calls the account feed through `@reslope/client`. A feed 401 shows the sign-in affordances enabled by the instance API, and a 403 shows an access-denied page with HTTP 403. At `/?scope=public` a visitor without an account gets the public list from `GET /api/v1/explore` instead. That read and the instance read use public requests. Both initial HTML and route data responses use `Cache-Control: private, no-store`.

The web listener forwards the browser session and normalized request scheme to account feed, authorization, identity, and artifact metadata reads. The gateway must overwrite `X-Forwarded-Proto` from the public connection scheme so the API can resolve the correct session cookie behind TLS termination. The portable client sends scope, folder, and sharing filters to the feed, strips those account filters from the public list, and preserves repeated tags and zero-based pages.

## Authorization and artifact preview

The API resolves the OAuth request through `/api/v1/oauth/authorize`. The gateway must supply trusted `X-Real-IP` or `X-Forwarded-For` for OAuth rate limits, including for visitors who have yet to sign in. The consent page submits the API-issued request ID to `/oauth/decision` as a native form. Device activation resolves the current browser account through `/api/v1/auth/me` and sends the entered code to `/api/v1/device/approve`. Keep both write routes on the browser's public origin so the API can verify the request origin.

The artifact page requests metadata from `/api/v1/artifacts/:slug?view=metadata` and embeds the authorized version through `/api/preview/:slug/`. Forward preview requests, their query parameters and their cookie headers to the API. The sandboxed iframe uses an opaque origin, and the API checks the read grant when serving preview bytes.

## Shared links

`/v/:token` uses the API's `/api/v1/shares/:token` decision for the selected version and renders only the authorized preview. Route `/api/v1/shares/:token/unlock` to the same-origin API so the native form can establish a reader cookie. The gateway should preserve the browser's `User-Agent` and speculative-load headers, and set trusted client addresses for share view counts. Share responses use `private, no-store` and `noindex, nofollow`. Public share cards may include artifact metadata. Protected cards use generic text even after the reader gains access.
