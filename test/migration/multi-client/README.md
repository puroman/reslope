# Standalone multi-client acceptance

From the repository root with Bun 1.5, Chromium and Docker available:

```sh
bun install
bun install --cwd cli
E2E_CHROME=/path/to/chromium bun run test:clients
```

This builds the archive reader, the API and the web app, and runs every file in this folder, two at a time. It needs a C compiler and libarchive (`brew install libarchive` on macOS). Name files to run only those, and set `SKIP_BUILD=1` to keep the builds: `SKIP_BUILD=1 bun run test:clients cross-service feed-upload`. Run all of them before you merge a change to the web app, the shared client or an answer of the API.

`cross-service` packs and installs the CLI, starts disposable PostgreSQL 18 and local storage, and launches the standalone API, web and a synthetic OIDC issuer on loopback. It proves one private artifact can be published by the installed CLI, updated by remote MCP and viewed in Chromium. A native client uses the browser's consent page, sign-in session and S256 PKCE to read that private artifact in the API feed, then verifies refresh and revocation. The test stops and restarts web to verify API continuity and the existing browser session.

To exercise a running `dev:standalone` deployment with its synthetic local issuer:

```sh
RESLOPE_MULTI_CLIENT_URL=http://127.0.0.1:4310/your-mount \
  E2E_CHROME=/path/to/chromium bun test --timeout 120000 ./test/migration/multi-client/cross-service.test.mts
```

Supply the public loopback URL printed by the launcher, including its mount if configured. Chromium approves a new device credential for the installed CLI, and MCP uses that credential for the same account. The test prints the retained private artifact URL and latest version. It leaves the running stack and artifact in place and removes the temporary CLI and Chromium profiles.

Run `bun test --timeout 120000 ./test/migration/multi-client/browser-publish.test.mts` with the same environment to publish a file with the upload button and read the exact saved version through the installed CLI and MCP. The CLI creates a public link pinned to the initial version and a passcode-protected link to the latest version. An unsigned Chromium profile opens both through the web app, and the CLI revokes both links. The published artifact stays private.

Run `bun test --timeout 120000 ./test/migration/multi-client/discussions.test.mts` with the same browser settings to open a discussion bookmark, anchor a thread, post a reply and reopen it. This also checks private access and the separate discussion on a revocable, revision-pinned share link.

Run `bun test --timeout 120000 ./test/migration/multi-client/templates.test.mts` to find a sales starter by task in the search of the library, inspect its sandbox, open a private copy and save a personal template on desktop at the root and phone under a prefix.

Run `bun test --timeout 120000 ./test/migration/multi-client/feed-actions.test.mts` to exercise the owner’s eight desktop actions, an old link to the removed update picker, mobile pinning and the public viewer’s permissions at both mounts.

Run `bun test --timeout 120000 ./test/migration/multi-client/feed-rail.test.mts` to check the sidebar on desktop and phone, ordered pins, unpinning, clearing title search, a tag from the menu and its pin, and folder creation at both mounts.

Run `bun test --timeout 120000 ./test/migration/multi-client/feed-views.test.mts ./test/migration/multi-client/feed-upload.test.mts` to check the desktop and phone layouts, official revisions, a conflicting official change the upload button, a dropped folder and the bookmark button from Setup at both mounts.

Run `bun test --timeout 120000 ./test/migration/multi-client/feed-recent.test.mts` to check browser-local history, direct historical revisions, fixed-version shares, passcode gates, revocation, deleted and closed artifacts, and clearing history at root and under `/migration`.

Run `bun test --timeout 120000 ./test/migration/multi-client/shared-collection.test.mts` to open a restricted collection link, sign in without losing its folder and search, recover from a failed request and follow a collection link from inside an artifact at both mounts.

Run `bun test --timeout 120000 ./test/migration/multi-client/account-preferences.test.mts` to verify the signed-out bookmark and the saved and inherited defaults on both mounts.

Run `bun test --timeout 120000 ./test/migration/multi-client/claim-tenants.test.mts` for explicit browser claims, and for who may rename a workspace and change its members, in isolated fixtures on both mounts.

Run `bun test --timeout 120000 ./test/migration/multi-client/admin-console.test.mts` to check which administration requests the server refuses and accepts at both mounts, and `admin-shell.test.mts` for the page at the old addresses.

Run `bun test --timeout 120000 ./test/migration/multi-client/public-discovery.test.mts` on disposable fixtures to check the signed-out home page, the Public view's search, sort, paging and owner visibility at both mounts.

Run `bun test --timeout 120000 ./test/migration/multi-client/reader-toolbar.test.mts ./test/migration/multi-client/reader-menu.test.mts` on disposable fixtures to verify reader metadata edits, pins, owner actions and signed-out prompts at both mounts.

Run `bun test --timeout 120000 ./test/migration/multi-client/package-reader.test.mts` to browse a package by keyboard as its owner and through a share link, and to return to the file list while a page is still loading, at both mounts.

Run `bun test --timeout 120000 ./test/migration/multi-client/reader-official.test.mts` to designate an older version, roll back and start a replacement from history when official metadata is unavailable.

Run `bun test --timeout 120000 ./test/migration/multi-client/live-reader.test.mts` to verify live editor updates, the reader refresh choice and pinned snapshots at both mounts.

Run `bun test --timeout 120000 ./test/migration/multi-client/preview-links.test.mts` to verify that regular and presentation previews ask before leaving the sandbox for a platform page at both mounts.

Run `bun test --timeout 120000 ./test/migration/multi-client/notification-target.test.mts` to open a notification from the inbox, jump to the recorded reply and verify access after the independent share is revoked at both mounts.

Run `bun test --timeout 120000 ./test/migration/multi-client/device-activation.test.mts` to verify the signed-out sign-in return, device approval and account and back links at both mounts.
