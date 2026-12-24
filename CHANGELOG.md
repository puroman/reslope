# Changelog

This file lists the changes people notice in each release: what is new, what is faster, what is fixed and what to do when upgrading. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). While Reslope is below 1.0, a minor version may contain breaking changes, and they always come first.

## Unreleased

### Added

- **The database upgrades itself.** When a new release needs a change, the API makes it at startup, all steps or none, and keeps your data. After this upgrade you can still go back to 0.2.2. ([#65](https://github.com/puroman/reslope/pull/65))

### Changed

- **New API addresses, with a version.** Everything is under `/api/v1`, and artifacts are at `/api/v1/artifacts` instead of `/api/sites`. The old addresses and older CLIs work until 0.4, so change your own scripts before then. The [address list](docs/API.md) shows what stays stable. Links to artifacts don't change. ([#79](https://github.com/puroman/reslope/pull/79))
- **Sidebar and top bars in the new look.** The bars are frosted glass, so content shows through as you scroll, and the notification bell is smaller to match the buttons beside it. ([#34](https://github.com/puroman/reslope/issues/34))
- **Library, shared folders and Explore in the new look.** Pins are easier to see, an official version shows as a green check with its number, and on phones the Explore search and the bar for selected artifacts have room to breathe. ([#34](https://github.com/puroman/reslope/issues/34))
- **Sharing in the new look.** The Share dialog, independent links, view history and bulk sharing use the same controls as the rest of the app, and link cards now fit a phone screen. ([#34](https://github.com/puroman/reslope/issues/34))
- **Reader in the new look.** The bar, menus and side panels stay dark and readable over a white page in the dark theme, and a retired, draft or older version is marked by one flat strip under the bar. ([#34](https://github.com/puroman/reslope/issues/34))
- **Upload and the editor in the new look.** Upload progress, results and problems each show as one clear card, the version list for editing is shorter, and on a phone the editor's toolbar takes two rows instead of three or four. ([#34](https://github.com/puroman/reslope/issues/34))
- **Comments in the new look.** Pins, the comment box, threads, the comments panel and notifications use the same controls as the rest of the app, names show again when you mention someone, and a failed image upload is marked in red. ([#34](https://github.com/puroman/reslope/issues/34))
- **Account, administration, workspaces and the agent guide in the new look.** The account menu is a solid sheet with roomier rows on a phone, setup steps sit on cards, and wide tables on a phone scroll by themselves instead of shrinking the page. ([#34](https://github.com/puroman/reslope/issues/34))
- **Who can comment is set in the Share dialog.** On artifacts that offer this choice, it moved there from the comments list options, next to “Allow comments”. Who can read and write comments stays the same. ([#34](https://github.com/puroman/reslope/issues/34))
- **Easier to see, reach and read.** Fields and focus rings stand out more in both themes, controls are at least 44 px under a finger, scrollbars look the same everywhere, and nothing moves or shows through when you ask your system for less motion or transparency. ([#34](https://github.com/puroman/reslope/issues/34))
- **One “Upload” button instead of a menu.** It sits in the top bar of the library and opens the file dialog at once. Drop a folder on the page or zip it, update an artifact from its own menu, and find the “Publish this page” bookmark button on the Setup page. ([#34](https://github.com/puroman/reslope/issues/34))

### Removed

- **“Paste HTML” is gone from the upload menu.** Save the HTML as a file and upload it. The API, the CLI, agents and the “Publish this page” bookmark button work as before. ([#34](https://github.com/puroman/reslope/issues/34))
- **The `/publish` page with its HTML form is gone.** Upload the file from the library instead. The address now shows “Page not found”. ([#34](https://github.com/puroman/reslope/issues/34))

### Fixed

- **“Upload new version” offers only what the artifact can take.** For an artifact made from one HTML file, the dialog no longer offers a folder or an archive, which the server then refused. ([#59](https://github.com/puroman/reslope/issues/59))
- **A click on the “Publish this page” bookmark button explains what to do.** It now says to drag the button to your bookmarks bar. Before, a click offered to publish the Setup page itself. ([#60](https://github.com/puroman/reslope/issues/60))
- **“Upload new version” is clear about documents and dropped folders.** For a PDF or Office document, the file button names only those formats. A folder or an archive dropped on an artifact made from one HTML file is refused at once, before anything is sent. ([#64](https://github.com/puroman/reslope/issues/64))

## 0.2.2 (2026-12-23)

Comments happen on the page itself, next to what they are about.

### Changed

- **Comments open next to the place they are about.** Pins with the author's face show where people commented. A press on one opens the conversation beside it, with the reply box inside. Before, comments opened in a separate panel and the reply box was at the bottom of the page. ([#38](https://github.com/puroman/reslope/pull/38))
- **The comment list is shorter and says what is left to do.** It starts with the open comments in the order of the page, with tabs for resolved comments and activity. Rare filters moved into one menu.
- **Resolve is one word and one step.** It opens the next comment, and you can undo it. Before, the same action was called End, Resolve and Ended.
- **Comments follow their text into new versions.** The reader stays on the current version and offers to open the original one. Before, it switched versions by itself.
- **A new look, first step.** Neutral grays, a black dark theme, rounder controls and larger text on every screen, set in your system's own font. The accent color of your installation stays. ([#34](https://github.com/puroman/reslope/issues/34))
- **Redrawn controls.** Buttons, text fields, drop-down lists, checkboxes and switches share one new style in light and dark. On phones buttons look smaller but keep a full-size touch area. ([#34](https://github.com/puroman/reslope/issues/34))
- **Dialogs, menus, tooltips and messages in the new look.** Softer shadows and rounder corners, and tooltips and messages are light in the light theme. ([#34](https://github.com/puroman/reslope/issues/34))
- **Navigation, cards, lists, tables and settings in the new look.** The current page stands out as a white card in the light theme, and lists sit on a raised surface with rounder corners. ([#34](https://github.com/puroman/reslope/issues/34))

### Added

- **Shortcuts for comments:** `C` to comment, `N` and `P` to move, `R` to reply, `E` to resolve. ([all of them](docs/COMMENTS.md#keyboard-shortcuts))
- **Hand comments to your agent.** Pick open comments and copy a request that tells your agent what to answer and how to link the new version.
- **Filters for comments that mention you and comments that a version answers.** The API has them as `mentioned` and `answered`.

### Fixed

- **On a phone, the Share dialog and its messages fit the screen.** A long title pushed the close button past the edge. ([#34](https://github.com/puroman/reslope/issues/34))

## 0.2.1 (2026-12-23)

### Breaking changes

- **People who can open an artifact can now edit it.** This applies to signed-in people whom the main link admits, on existing artifacts too. Each edit is a new version that the owner can roll back. Title, sharing, capabilities and deletion stay with the owner and editors. Guests, passcodes and signed-out visitors never get it. To keep the behavior of 0.2.0, set `RESLOPE_DEFAULT_VIEWER_ACCESS=view` before upgrading. [Details](docs/RBAC.md#editing-by-viewers)

### Added

- **Choose who edits at every level.** Set a default for the server under Administration → Settings, another for a workspace, and a different one for a single artifact in its Share dialog, with `reslope access <slug> --viewers`, or through your agent.
- **Comments on new artifacts have a server default.** Set `RESLOPE_DEFAULT_COMMENTS=off` or change it under Administration → Settings.
- **Agents can resolve and reopen comment threads.** Ask your agent to resolve the comments it answered and it uses the new `reslope_comment_status` tool, with the same permissions as in the browser. ([#29](https://github.com/puroman/reslope/issues/29))

### Faster and smaller

- **Library cards show pictures on new installations.** Before, a server without Gotenberg loaded every page live inside its card. The bundled one now takes pictures in 100 MB of memory instead of about 1 GB, or 400 MB on a server without swap. ([#28](https://github.com/puroman/reslope/pull/28))

### Fixed

- **The layout check for card previews waits up to 20 seconds instead of 8.** It could time out when the browser had to start first.

### Upgrade steps

- If anyone may sign in to your server, set `RESLOPE_DEFAULT_VIEWER_ACCESS=view`. Otherwise every account can edit every public and unlisted artifact.
- An existing `.env` keeps its setting. For pictures without Office previews, set `RESLOPE_WITH_GOTENBERG=pictures` and run `make up`. It downloads about 500 MB once.

## 0.2.0 (2026-12-23)

A cleaned-up codebase, a faster product and one runtime. Bun now runs both servers, the CLI, the tests and the images, and Node.js is gone. Addresses, stored content, permissions and settings stay as they were in 0.1.

### Breaking changes

- **The CLI needs [Bun](https://bun.com/docs/installation) 1.5.** Node.js no longer runs it. [Install it again](cli/README.md#from-checkout-to-first-report). ([#20](https://github.com/puroman/reslope/pull/20))
- **Image builds use `BUN_IMAGE`** instead of `NODE_IMAGE`. This matters only if you build through a mirror. ([#20](https://github.com/puroman/reslope/pull/20))

### Faster and smaller

Bun 1.5 against Node.js 24, on the same machine and data ([benchmarks](docs/BENCHMARKS.md)):

- The servers answer about **twice as many requests per second**, with about half the CPU time for each, or less.
- The API uses **77 MB instead of 428 MB** after load, and the web app 75 MB instead of 249 MB.
- Containers start two to three times faster.
- The images are larger: 191 MB instead of 171 MB for the API, and 152 MB instead of 118 MB for the web app.

Measured against 0.1, before the move to Bun:

- Comments load in about a quarter of the time.
- The feed, artifact details, version history and the reader take about 20% less time.
- Publishing takes about 15% less and saving an edit about 8% less.

### Added

- CLI: `reslope push` and `reslope pull` keep a local folder and an artifact in step, and refuse to overwrite a newer version. ([#21](https://github.com/puroman/reslope/pull/21))
- CLI: `reslope set` changes the title, description, tags and folder without a new version. ([#25](https://github.com/puroman/reslope/pull/25))
- Panels, menus and dialogs fit small screens and return the keyboard focus to where it was.

### Changed

- CLI commands are grouped under `versions`, `access` and `outline`. The old names still work. ([#23](https://github.com/puroman/reslope/pull/23))
- MCP: `reslope_get_site` is now `reslope_get_artifact`, and `reslope_rollback` is `reslope_restore_version`. The old names still work and will be removed in the next minor release. ([#17](https://github.com/puroman/reslope/pull/17))

### Fixed

- Disabling an account ends its sessions, publish keys, app tokens and approved devices in one step.
- Refused uploads and dropped connections recover cleanly. The server keeps running when PostgreSQL drops in the middle of a query.
- Comments written by an API on Bun are stored correctly, so search finds them. ([#20](https://github.com/puroman/reslope/pull/20))
- The CLI stops when a file changes during its upload, and ignores Bun settings in the current folder. ([#20](https://github.com/puroman/reslope/pull/20))
- Backups and restores warn about damaged data and keep files and database paired.
- Drafts, read marks and upload claims stay with the account that made them.

### Upgrade from 0.1

1. [Back up](SELFHOST.md#backups) the database and the files.
2. Update the `api` and `web` images together. A 0.1 database opens as it is, and you can go back to 0.1.
3. Save open edits, then reload open tabs.
4. Add the publish bookmark again. The old one no longer works.
5. Only if you already ran the API on Bun: convert `jsonb` values of type `string` in `comment_messages` and `comment_threads`. [#20](https://github.com/puroman/reslope/pull/20) explains why.
