# Standalone multi-client acceptance

From the repository root with Node 24, Chromium and Docker available:

```sh
npm ci
npm ci --prefix cli
npm run build -w @reslope/api
npm run build -w @reslope/web
E2E_CHROME=/path/to/chromium node --test test/migration/multi-client/cross-service.test.mjs
```

The test packs and installs the CLI, starts disposable PostgreSQL 18 and local storage, and launches the standalone API, web and a synthetic OIDC issuer on loopback. It proves one private artifact can be published by the installed CLI, updated by remote MCP and viewed in Chromium. A native client uses the browser's consent page, sign-in session and S256 PKCE to read that private artifact in the API feed, then verifies refresh and revocation. The test stops and restarts web to verify API continuity and the existing browser session.

To exercise a running `dev:standalone` deployment with its synthetic local issuer:

```sh
RESLOPE_MULTI_CLIENT_URL=http://127.0.0.1:4310/your-mount \
  E2E_CHROME=/path/to/chromium node --test test/migration/multi-client/cross-service.test.mjs
```

Supply the public loopback URL printed by the launcher, including its mount if configured. Chromium approves a new device credential for the installed CLI, and MCP uses that credential for the same account. The test prints the retained private artifact URL and latest version. It leaves the running stack and artifact in place and removes the temporary CLI and Chromium profiles.

Run `node --test test/migration/multi-client/browser-publish.test.mjs` with the same environment to publish through the HTML form and read the exact saved version through the installed CLI and MCP. The CLI creates a public link pinned to the initial version and a passcode-protected link to the latest version. An unsigned Chromium profile opens both through the web app, and the CLI revokes both links. The published artifact stays private.

Run `node --test test/migration/multi-client/editor.test.mjs` with `E2E_CHROME` set to check revision selection, visual and source saves, stale writes, and denied access. The test runs at root and under `/migration` using disposable stacks. Setting `RESLOPE_MULTI_CLIENT_URL` exercises the supplied local deployment once.

Run `node --test test/migration/multi-client/discussions.test.mjs` with the same browser settings to open a discussion bookmark, anchor a thread, post a reply and reopen it. This also checks private access and the separate discussion on a revocable, revision-pinned share link.

Run `node --test test/migration/multi-client/feed-actions.test.mjs` to exercise the owner’s eight desktop actions, the update picker, mobile pinning and the public viewer’s permissions at both mounts.

Run `node --test test/migration/multi-client/feed-rail.test.mjs` to check desktop and phone filter navigation, ordered pins, unpinning, clearing title search, grouped tags and folder creation at both mounts.

Run `node --test --test-concurrency=1 test/migration/multi-client/feed-views.test.mjs test/migration/multi-client/feed-upload.test.mjs` to check the desktop and phone layouts, official revisions, a conflicting official change and all six upload-menu entries at both mounts.

Run `node --test test/migration/multi-client/feed-recent.test.mjs` to check browser-local history, direct historical revisions, fixed-version shares, passcode gates, revocation, deleted and closed artifacts, and clearing history at root and under `/migration`.

Run `node --test test/migration/multi-client/shared-collection.test.mjs` to open a restricted collection link, sign in without losing its folder and search, recover from a failed request and follow a collection link from inside an artifact at both mounts.

Run `node --test test/migration/multi-client/account-preferences.test.mjs` to verify the signed-out bookmarks, saved and inherited defaults, and the signed-in authorization resource picker on both mounts.

Run `node --test test/migration/multi-client/claim-tenants.test.mjs` for explicit browser claims, tenant settings and membership changes in isolated fixtures on both mounts.

Run `node --test test/migration/multi-client/admin-console.test.mjs` to exercise the administrator console, assign an owner and verify its role gate at both mounts.

Run `node --test test/migration/multi-client/public-discovery.test.mjs` on disposable fixtures to check the signed-out home page, Explore search, sort, paging and owner visibility at both mounts.

Run `node --test --test-concurrency=1 test/migration/multi-client/reader-toolbar.test.mjs test/migration/multi-client/reader-menu.test.mjs` on disposable fixtures to verify reader metadata edits, pins, owner actions and signed-out prompts at both mounts.

Run `node --test test/migration/multi-client/package-reader.test.mjs` to browse a package by keyboard as its owner and through a share link, and to return to the file list while a page is still loading, at both mounts.

Run `node --test test/migration/multi-client/reader-official.test.mjs` to designate an older version, roll back and start a replacement from history when official metadata is unavailable.

Run `node --test test/migration/multi-client/live-reader.test.mjs` to verify live editor updates, the reader refresh choice and pinned snapshots at both mounts.

Run `node --test test/migration/multi-client/preview-links.test.mjs` to verify that regular and presentation previews ask before leaving the sandbox for a platform page at both mounts.

Run `node --test test/migration/multi-client/notification-target.test.mjs` to exercise the feed notification bell, jump to the recorded reply and verify access after the independent share is revoked at both mounts.

Run `node --test test/migration/multi-client/device-activation.test.mjs` to verify the signed-out sign-in return, device approval and account and back links at both mounts.
