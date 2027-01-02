# Changelog

This file lists the changes people notice in each release: what is new, what is faster, what is fixed and what to do when upgrading. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). While Reslope is below 1.0, a minor version may contain breaking changes, and they always come first. Changes for the next release are in [changelog](changelog).

## 0.7.1 (2027-01-02)

A Windows installer, the bundled reslope command, a clearer library sidebar, and a cleaner domain-agnostic reader.

### Added

- **The desktop app has an installer for Windows.** It needs 64-bit Windows 10 or later and no administrator. It opens your servers, and a library on the computer itself is not there yet. ([details](apps/desktop/README.md#install-the-app))
- **The desktop app brings the `reslope` command.** New terminals, and agents in them, find the command line in the version of the app on macOS, Linux and Windows. Settings turns it off on macOS and Windows, and a `reslope` that you installed yourself stays as it is. ([details](apps/desktop/README.md#the-command-reslope))
- **Every site has an icon in the browser tab.** Set one with `reslope sites icon set` without a new version, or keep it in the files of the site. A site without an icon shows the one of your Reslope server. ([details](docs/SITES.md#the-icon-in-the-browser-tab))
- **The desktop app checks English spelling on Linux and Windows.** It underlines mistakes in comments when English is the first language of your system. The dictionaries are inside the app, so it still asks nobody but your servers and GitHub. ([details](apps/desktop/README.md))

### Changed

- **The library opens with My artifacts.** The sidebar lists what you made and **Shared with you** as separate places. All artifacts moved to the filters above the list, and you can pin it to the sidebar. Links with a search, a tag or a collection still look through everything.
- **The groups of the sidebar fold.** Press Library or Pinned to hide its rows. The browser remembers your choice.

### Removed

- **The reader no longer imports wearable data.** Records you already imported stay private in the app. Open **More → My data** to export or delete them. ([details](docs/WEARABLES.md))
- **App alerts have a general Timers kind in place of rest timers.** If you used rest timers, turn on **Timers** under **More → App alerts**. Apps schedule them with `kind: "timer"`, and `kind: "rest"` is no longer accepted. ([details](docs/ARTIFACT-RUNTIME.md#app-alerts))

### Fixed

- **The window's buttons stay in line on Windows and Linux.** With Zoom in or Zoom out they keep to the middle of the library's bar.
- **Turning on Sites no longer drops your own redirects.** Put site blocks that only your server has into `deploy/extra.caddy`, and the bundled Caddy keeps them. ([details](SELFHOST.md#sites))

## 0.7.0 (2027-01-02)

Publish an artifact on your own domain. Agents can set up the site, preview drafts, schedule articles and roll back a publication through HTTP, MCP or the CLI.

### Breaking changes

- **Pages of Reslope can no longer be shown inside another site.** This protects people from being tricked into clicking in a hidden frame. It also applies to shared links, which could be embedded before.
- **Every change made in the browser proves where it comes from.** A write signed with the session cookie now needs the exact address of the server and a token of that session. Nobody has to sign in again, and apps and programs that send a token work as before. A script that signs its writes with a copied cookie has to send the token too. ([details](docs/API.md#writes-with-a-session-cookie))

### Added

- **Administer a server from an agent.** Nine `reslope_admin_` MCP tools read the state of the server, change settings, accounts and any artifact, and run maintenance. They need the operator token or an administrator's token with the same powers as the command line. ([details](docs/MCP.md#administer-a-server))
- **Agents read your notifications.** MCP tools list them, say where each one leads and mark them as read, and `reslope notifications show` names the discussion behind one. ([details](docs/COMMENTS.md#notifications))
- **Agents can wait for changes, open shared folders and find people.** New MCP tools cover what the command line already did, including server information and administrator actions on your artifact. ([details](docs/MCP.md))
- **Agents can manage your tokens and connected apps.** New MCP tools list, create and end personal tokens, sign out, and list and disconnect apps. They need a token with the power `sign-ins`, which now also creates ordinary tokens. Such a token has no extra powers and ends no later than the one that made it. ([details](docs/MCP.md#tokens-and-connected-apps))
- **Agents can claim work published without an account.** Through `reslope mcp`, `reslope_claim_list` shows what this computer published and `reslope_claim` moves it into your account. ([details](cli/README.md#publish-without-an-account))
- **Agents and the command line can set up Live connectors.** The owner allows it with `reslope login --allow connectors`. Then `reslope connectors set-key`, `approve` and `connect`, and the matching MCP tools, store keys, approve changes and start connections to Google Docs and Linear. ([details](docs/LIVE-ARTIFACTS.md#with-a-command-or-an-agent))
- **Agents can back up and restore artifact data over MCP.** New tools show when the data last changed, list earlier states, export the data and restore a state. ([details](docs/ARTIFACT-DATA.md#agents))
- **Agents can create, delete and import folders over MCP.** Use `reslope_folder_create`, `reslope_folder_delete` and `reslope_folder_import`. Deleting a folder keeps its artifacts. ([details](docs/MCP.md))
- **Agents can manage sharing for folders and several artifacts at once.** New MCP tools read and set sharing defaults, share a folder or the whole library, change access to up to 12 artifacts and move up to 100. Changes to existing artifacts are previewed first. ([details](docs/API.md#preview-and-confirm-changes))
- **Your agent can manage your own records in an app.** Review, export, share, withdraw or delete them with `reslope data personal` or `reslope_data_personal`, and see what an app lets you do with `reslope data runtime` or `reslope_data_runtime`. Both work with a token. ([details](docs/ARTIFACT-DATA.md#your-own-records))
- **An artifact can be a website on your own domain.** Agents build it end to end through MCP, the command line or HTTP: pages, templates, blog posts and pictures, several languages, feeds, redirects, private previews, scheduling and going back to an earlier state. Each agent gets its own token with only the rights, sites and host names that you choose. Sites is off until the operator sets `RESLOPE_SITES=on`. ([details](docs/SITES.md))
- **Move a website without losing an address.** `reslope sites compare` checks every page and file of an existing website against the new site before the DNS moves. ([details](docs/SITES.md#move-an-existing-website-here))
- **Sites tell other programs what happened.** Signed webhooks report publications, host names, reviews and comments. Administrators can install small plugins that run in a sandbox, and a site can take its articles from the API of another CMS. ([details](docs/SITES.md#webhooks))
- **A shared page can have a short address of its own.** With `RESLOPE_PUBLIC_SHARE_DOMAIN` an owner can open one exact version of a public artifact outside the reader. The address closes for good when the link changes, ends or is revoked. ([details](docs/SITES.md#shared-pages-without-the-reader))
- **Reslope Cloud runs sites for many customers.** With `RESLOPE_CLOUD=on` each workspace has its own address, quotas and domains. Administrators can review new sites, suspend a workspace and handle reports of abuse. ([details](SELFHOST.md#sites))
- **An agent can connect a program or an app for you.** With a token that may manage your sign-ins, use `reslope tokens approve`, `reslope apps approve` or the new agent tools. What it approves gets no more powers than that token has and ends no later. ([details](docs/API.md#approve-a-device-or-an-app-with-a-token))

### Upgrade steps

1. **Back up before upgrading.** Run `make backup`, save the current environment and both images, and back up S3 separately if you use it. Upgrade the API and web together. From the release checkout run `make doctor`, `make build` and `make up`. The API applies `0012-app-approval-end` for app approval expiry and `0013-hosted-sites` on startup, including the new `site.publish` permission. Verify an existing login, a write and a share before enabling Sites.
2. **Keep the current app URL.** Sites and Cloud are off by default. To serve websites, set `RESLOPE_SITES=on`, an HTTPS `RESLOPE_PUBLIC_URL`, its host in `RESLOPE_DOMAIN` and distinct random values for `RESLOPE_INTERNAL_TOKEN` and `RESLOPE_SITES_ASK_TOKEN`. Keep the internal port private. See [Sites settings and TLS](SELFHOST.md#sites) for optional domains, DNS-01, management credentials, storage limits and Cloud.
3. **Check existing collections.** Declared Artifact Data collections move to PostgreSQL as drafts. If validation returns `documents_do_not_fit`, correct the listed documents and retry. Other collections stay in place. Check public fields and publish the drafts you want visitors to see. Reverting images does not move edits back to SQLite. For a full rollback, restore the matching [backup](SELFHOST.md#backups) and files with the previous release.

## 0.6.6 (2027-01-02)

Every server has its own icon in the apps, phones open artifact links in the app, and agents can do much more over MCP: pins, uploads, sharing, roles, comments, likes and workspaces.

### Faster and smaller

- PostgreSQL records new files individually during a folder upload. Existing uploads can continue after the upgrade.

### Added

- **Open artifact links in the mobile app.** After signing in on your phone, open links with a connected account or stay in the browser. If several accounts match, choose which one to use.
- **Agents can manage your pins.** The MCP tools `reslope_pins`, `reslope_pin` and `reslope_unpin` list, add and remove the artifacts at the top of your library. ([details](docs/MCP.md))
- **Agents and the command line can use personal shortcuts.** `reslope_shortcut_prepare` and `reslope shortcuts prepare` give what a launcher keeps, and `resolve` says what it opens now. ([details](docs/API.md#open-a-personal-shortcut))
- **Agents can list your uploads and open a preview.** `reslope_upload_list` shows what is unfinished, waiting or failed. `reslope_preview_address` and `reslope preview-url` give a temporary address for one version. ([details](docs/MCP.md#tools))
- **Agents can take part in discussions over MCP.** On request they start threads on a file, quote or image place, edit, delete, react, follow, attach images and mark comments as read, with your own rights. ([details](docs/COMMENTS.md#agents))
- **Agents can check copies, control data copying, hand over artifacts and download originals over MCP.** `reslope_fork_options` shows what a copy can include, `reslope_set_data_copy` allows or stops copying the shared data, `reslope_transfer_ownership` makes another member the owner, and `reslope_export` takes `original`. ([details](docs/MCP.md))
- **Agents can read and change likes over MCP.** `reslope_likes` shows the count and recent likes, and `reslope_like` likes an artifact or takes the like back for a personal account. ([details](docs/COMMENTS.md))
- **Agents can manage roles.** MCP tools show who has a role on an artifact or workspace, explain your own access, and give, change or remove a role. They follow the same rights as the API and the `reslope access` commands. ([details](docs/RBAC.md))
- **Agents can manage sharing over MCP.** They can set a passcode, change separate links and their guests, invite people to a private app, choose who may comment and list visits. With a passcode from you, they can also read a protected artifact. ([details](docs/MCP.md#tools))
- **Agents can manage workspaces over MCP.** New tools list and create workspaces, change their members and set their defaults, with the same permissions as the HTTP API. ([details](docs/MCP.md#tools))

### Changed

- **Every server has its icon in the apps.** The desktop menu and the phone app show the Reslope mark for a server without an icon of its own, instead of a letter or a symbol. A server that was built with its own icon now sends it to the apps. In the desktop menu the check of the current server is at the end of its row, and accounts on one server stand below its name.
- **The Mac disk image has a window of its own.** It shows Reslope and the Applications folder side by side on the painted slope of the website, instead of two icons in a bare window.
- The bundled Caddyfile now redirects HTTP and HTTPS requests for `reslope.space`, `rslp.io` and their `www` hosts to `https://reslope.dev` with a temporary 302, preserving the path and query. [Operator guide](deploy/README-redirects.md)

### Fixed

- Mention search finds commenters even when many matching viewers cannot read the discussion.

## 0.6.5 (2027-01-01)

The desktop app of 0.6.4, with one fix. 0.6.4 itself has no downloads.

### Fixed

- **The desktop app quits at once.** With a library on your computer, a quit could take five seconds and count as an unclean stop, because the app's browser kept an unused connection open. Servers stop faster for the same reason.

## 0.6.4 (2027-01-01)

A server can have its own colors and icon, in the browser, on the desktop and on phones. The sidebar of the Mac app is see-through again, and every screen now follows the same design rules.

### Added

- **Give your library its own look.** Administrators can [set a server accent, theme and icon](SELFHOST.md#give-the-server-its-own-look) for the web app, sign-in page and browser tabs. ([#1163](https://github.com/puroman/reslope/pull/1163))
- **Recognize each server on your desktop or phone.** The app switches colors and icons when you switch servers and remembers them offline. In the desktop menu every server then has an icon.
- **Choose a layout in shared collections.** Switch between Large grid, Small grid and Table. Your browser remembers the choice for each link, even when signed out.

### Changed

- **PDF and Office previews use your browser’s PDF reader.** If your browser blocks embedded PDFs, download the original. You can still read existing comments and comment on the whole document. Presentation mode and new page pins, including `comments add --page`, are unavailable. ([#1121 — Support documents natively instead of converting them to PDF](https://github.com/puroman/reslope/issues/1121))
- **The desktop app's own screens look like the rest of Reslope.** Servers, settings, sign-in, menus and messages use the same colors, type, corners and controls as the web app.
- **The app icon is now tinted glass.** On iPhone, iPad, Mac and Android the three shapes catch the light, and you see them bend where they overlap. The logo in the browser stays flat.
- **The pages around a document look like the rest of Reslope.** The PDF and download pages, a text file, and the note about a missing page were dark blue in every theme. They are light or dark now, with the same buttons and colors. The cover that an artifact gets without a picture has the product's colors too.

### Fixed

- **The sidebar is see-through again.** In the Mac app it lets the window's material through, in the light or dark of the theme you chose. On tablets and phones the library's sidebar lets the page through, as the panels of an artifact do.
- **The desktop app clears cached icons when you sign out.** A deleted icon could still appear after you signed back in.
- **The server menu of the desktop app is easy to read.** The words of the sidebar no longer show through it, and each shortcut stands on the line of its server.
- **A company look without a theme works again.** A look file that names no `theme` takes `neutral`. An unknown name stops with the list of themes.
- **The Mac app follows the system appearance again** when you switch back to System from Light or Dark.
- **The phone apps keep the same measures everywhere.** Icons, pressed and switched-off buttons look the same on every screen. On Android the template cards stand out from the page again, and the shadow of the server's button is round. The first screen shows today's mark and not the old ring.
- **Search for longer phrases on SQLite.** Searches with several terms, including Chinese phrases, could fail when checking access to shared apps.
- **A damaged agent file no longer leaves its access behind.** The desktop app keeps the ID it needs to end the old access when you reconnect or disconnect.
- **The desktop app checks for links inside database copies.** It explains when a link prevents a safe copy or restore and leaves the original files in place.
- **The desktop app shows the current server error.** A background check can no longer supply the error number for a different failure.
- **Signing in again keeps an unfinished title.** When a desktop session expires, the same account can continue editing the open page.
- **Desktop reader controls stay within reach.** Back asks before leaving a sharing change in progress. Shift+Tab returns to the strip, Comments takes keyboard focus, and small windows keep the comment field and navigation visible.
- **The desktop app checks again before reloading a page when a session ends.** If a comment did not go through, you can send the draft again.
- **The desktop menu closes smoothly when you open Versions.** A late resize no longer brings the top of the menu back for a frame.
- **Stopping the development stack cleans up after itself.** Ctrl-C in `bun run dev` removes the temporary PostgreSQL and upload data even when the interrupt arrives twice. ([quickstart](CONTRIBUTING.md#quickstart-for-contributors))

## 0.6.3 (2027-01-01)

Invite friends to a private app, save progress from your phone or chat, and choose which results to share. Start with Saturday Club, a weekly activity challenge. ([#1115](https://github.com/puroman/reslope/pull/1115))

### Added

- **Start a fitness club with friends.** The [Saturday Club template](docs/SHARED-APPS.md) keeps a private workout journal, times sets and counts shared results toward a weekly competition. Log an activity from the app or a connected agent.
- **Invite someone to use a private app.** Choose **Can use app** in Share. They can join with the invited account, save data and find the app in their library without gaining editing rights. You can revoke access and they can leave. ([details](docs/RBAC.md#can-use-app))
- **Control your records in shared apps.** Open More → My data to export or delete your private records. In apps that support summaries, review the exact fields before sharing and withdraw a result whenever you want. Editing a private record removes its old summary. ([details](docs/ARTIFACT-DATA.md#personal-records-and-summaries))
- **Keep a joined app handy.** Pin it or create a shortcut after first use. Web shortcuts open directly with one floating menu. You can finish your work before switching to a newly published version. ([details](apps/web/README.md#install-an-artifact))
- **Resume an app on this device.** Apps can keep drafts across reloads and retry saves after a lost connection. The web reader shows what is still pending and lets you download conflicting edits. ([details](docs/ARTIFACT-RUNTIME.md#resume-work-on-this-device))
- **Open a web shortcut offline.** Save a single-file app with a passphrase, resume your work without a connection and unlock again online to sync pending edits. ([details](apps/web/README.md#open-a-single-file-app-offline))
- **Choose alerts for each app.** In the web reader, open More → App alerts to turn on rest timers (renamed to Timers in 0.7.1), group activity or reminders, cancel a scheduled alert or allow background notifications while the app is open. ([details](docs/ARTIFACT-RUNTIME.md#app-alerts))
- **Import workouts into your own app data.** *(Removed in 0.7.1.)* Review Apple Health or CSV workouts before saving, refresh a linked file in supported browsers and disconnect or remove imports at any time. ([details](docs/WEARABLES.md))
- **Run an app’s named actions from chat or the command line.** For example, log a workout privately and read it back. Reslope checks the inputs and your access, and a retry with the same operation key records it once. ([details](docs/ARTIFACT-DATA.md#named-actions))
- **Pages can save related changes together.** A page can check document versions before saving and retry a lost response without saving twice. ([details](docs/ARTIFACT-RUNTIME.md#save-related-changes-together))
- **MCP tools take an artifact's address.** Paste the `/s/` link in place of the slug. A link to another server is refused before anything is read or changed. ([details](docs/MCP.md#several-servers))

### Changed

- **Agents can tell your Reslope servers apart.** Each MCP server now gives its name and address when it connects and in every tool that can change something. Agents are told how to choose between several, and to stop if the right one is missing. ([details](docs/MCP.md#several-servers))

## 0.6.2 (2027-01-01)

The first desktop app with the new design of 0.6.0, and one fix for it. Servers can stay on 0.6.0. There is no 0.6.1: its build stopped before anything was published.

### Fixed

- **The sidebar button of the desktop app works again after a quick reload.** It stayed off if you switched to another server and reloaded its page at once.

## 0.6.0 (2027-01-01)

Reslope has a calmer look in the browser, on the desktop and on phones. Collections, artifacts and templates share one list and one search, and notifications are an inbox.

### Added

- **Collections have tags, like artifacts.** Set them with "Name and tags" in the menu of a collection, over the API, with `reslope folders tags` or with `reslope_tags`. Filter or search by a tag to find the collection again. Only you see these tags, also when you share the collection. ([details](docs/API.md#rename-a-folder-or-change-its-tags))
- **A saved template shows its picture, who made it and when, and has an address.** Copy the address to send a template to a colleague. It opens after signing in and in any workspace that both of you belong to. The command line and agents get the same details. ([details](docs/API.md#use-the-template-library))
- **Open a saved artifact from your [Home Screen](apps/mobile/README.md#open-an-artifact-from-the-home-screen), [desktop](apps/desktop/README.md#open-an-artifact-from-the-desktop) or [browser](apps/web/README.md#install-an-artifact).** Choose the shortcut action in **More** on a library card or in the reader. The shortcut opens the latest version you can read with the same account, even after a rename or move. Removing it leaves the artifact and its pins in place.
- **Artifacts with a passcode open in the phone app.** Enter the passcode that you were given, and read and comment as with any other artifact. The app asks again after 12 hours, after a restart, or when the passcode has changed.
- **Administrators can hide built-in templates.** Choose "Hide built-in templates" in the template library or run `reslope admin config set builtinTemplates=off --yes`. Personal and workspace templates and existing copies stay available.
- **Your own tools can read the library as the apps do.** One request lists collections beside artifacts, only collections, or the results of a search in artifacts, collections and templates. A notification brings the address, version and picture of its artifact. ([library](docs/API.md#show-a-persons-library), [notifications](docs/API.md#the-artifact-of-a-notification))

### Changed

- **Reslope has a new logo.** A blue square, a yellow triangle and a red circle on top replace the teal ring, in the browser, the sidebar, link previews and the apps. The iPhone and Mac apps have a layered glass icon on the dotted canvas of the library. It follows light, dark, clear and tinted home screens, and Android has one for themed icons.
- **The library is one list, as a large grid, a small grid or a table.** Previews lie on the page as sheets, and collections stand among the artifacts as piles that show their newest artifacts. The button at the end of the bar changes the layout, and each view keeps its own.
- **One search field finds artifacts, collections and templates.** The results come in one list with one count.
- **Yours, Shared with you, Recent, Public and your tags are filters now.** They are in the menu above the list, also inside a collection. Pin one that you use often to keep it in the sidebar of this browser. Links with filters open as before.
- **Notifications are an inbox.** Read a message beside the list, with the picture of its artifact, and open the artifact next to it on a wide screen. Opening a message marks it as read, and the arrow keys go through the list. Links to a notification still work. ([details](docs/COMMENTS.md#notifications))
- **An artifact has one bar above it, in its own color.** Back, the name, Comments, Share and More are always there, and nothing of the artifact is under them. Full screen hides the bar and brings back the floating controls. The sidebar opens over the artifact, and panels let its colors through while their text stays readable.
- **Templates open as a page of the library** instead of a window over it.
- **The desktop app has no strip across the top any more.** The sidebar goes up to the top of the window with the server's name in it, and on macOS it is see-through. On Linux and Windows the menu bar is under **All commands** in the menu of the server's name, or F10. ([details](apps/desktop/README.md))
- **The phone app has the same library, search and inbox as the browser.** Choose one preview in a row, two or a table for each view, and use the same filters. Tap a message to read all of it, and go on to the discussion with **Open in artifact**. ([details](docs/PHONE.md))
- **An artifact in the phone app has a bar in its own color.** It has the name and the buttons, and **Full screen** hides it until you need it again.
- **Settings in the phone app say which version you have.** Once an update has been downloaded, **Update ready** restarts the app with it.
- **reslope.dev shows the app itself.** Try the desktop, web and phone apps on the page with sample artifacts, in light or dark. ([details](website/README.md))

### Fixed

- **A press on Share, Full screen or More works while the artifact is still loading.** Until now a very early press could get lost.
- **The cover of a collection stays readable on a phone.** A title of two lines no longer squeezes the symbol above it.
- **A link to the templates no longer draws the page twice.**
- **Android's menu of a list has the app's own colors.** The chosen layout is gray instead of pink, and the filters have their title.

### Upgrade steps

Back up your database, then update the `api` and `web` images together. The API adds one table for the tags of collections at startup, and no setting changes. An app of this release also works with a 0.5 server, without the parts that need the new one.

## 0.5.1 (2026-12-31)

Pin artifacts and collections in the new library sidebar. On desktop, switch accounts from the top of the window and keep typing in Search as you resize it.

### Added

- **An artifact can have its own icon.** Name a PNG, SVG, WebP or JPEG file as `icon` in `reslope.json`. The feed says which artifacts have one, and the server draws it as a small PNG for people who can open the artifact. Artifacts published before this release get theirs when you publish them again. ([details](docs/RESLOPE-JSON.md))
- **Move from the browser to the desktop app.** Choose "Open in the app" in the artifact menu on macOS or Linux to keep the same account, version and comment.
- **Start an artifact from a template.** Search by task, inspect a starter and make a private copy. Save your own version for yourself or, as a workspace administrator, publish a separate snapshot for colleagues. The [API](docs/API.md#use-the-template-library), CLI and MCP support the same steps.
- **TestFlight builds can download compatible fixes in the background.** The app uses them the next time it starts. Changes to native code still need a new build.
- **Try a report with two versions.** Generate sample HTML files locally, then follow [the example](cli/examples/README.md) to revise a report at the same link in a browser or with the CLI.

### Changed

- **The library has one sidebar on every screen.** Your pinned artifacts are in it with their own icons and open with one press. Below them are All artifacts, Collections, Templates and Notifications. Yours, Shared with you, Recent and Public are under More. On a phone it looks like the sidebar of the phone app, with Search and Settings at the bottom.
- **Folders are now called collections in the library.** They have a page of their own, where you also create them, and "Pin to sidebar" keeps the ones you open often in the sidebar of this browser. Links to a folder still work.
- **The desktop app shows whose library is open.** A round mark stands beside the name at the top. Click it, or press Ctrl+Tab, to go to the next account, and hold Shift to go back. The name still opens the list of accounts, with Add server.
- **The phone library has a sidebar.** Swipe right or tap the server icon to switch accounts, open a pinned artifact or jump to a collection. Swipe across the account to switch and below it to close the sidebar. Collections are the folders you made in the browser. Your phone can keep a shortcut to each one and loads pinned artifacts in the background so they open faster.
- **Tell pinned artifacts apart in the phone sidebar.** Each one shows the icon from its [`reslope.json`](docs/RESLOPE-JSON.md), or the first letter of its title when there is no icon or the server is older. Update the server to see custom icons.
- **Share an artifact between agents.** The [setup guide](https://reslope.dev/llms.txt) explains how to connect to your server, find existing files and save edits at the same link.
- **Explore Reslope before installing it.** Open an example on [reslope.dev](https://reslope.dev/), turn a bike report into a small app and copy the setup link for your agent.

### Fixed

- **Search in the desktop app keeps the keyboard when you make the window narrow.** The sidebar stays open while you type there.
- Pinned pages on phones now switch to the live page after a tap or scroll. The app keeps your place and offers **Open** if you edited a field in the saved copy.
- **Comments stay closed when a new version arrives.** If you close the panel while writing, you can open it again to find your draft.
- **Docker images built from a private checkout now start correctly.** The web and API processes can read their bundled files even when the checkout was created with `umask 077`.

## 0.5.0 (2026-12-29)

Reslope brings your servers and a library on your own computer into one desktop window. The phone changes below need a separate app build.

### Added

#### Desktop app

- **Choose an installer.** The desktop app supports Apple silicon Macs running macOS 13 or later, Debian 12 or later and Ubuntu 22.04 or later. Linux packages target amd64 and arm64. To connect to a server, use Reslope 0.3.1 or later. [Install the app](apps/desktop/README.md#install-the-app)
- **Switch servers and accounts without losing your place.** Sign in through your browser, then switch between accounts from the top of the window. Each one keeps its own open page. [Using the desktop app](apps/desktop/README.md)
- **Keep a library on this computer.** Choose **This Mac** on Apple silicon or **This computer** on Linux to start a local library. Its files and database stay on your computer. [How the local library works](apps/desktop/README.md#running-a-library-on-this-computer)
- **Move work between your computer and a server.** Use **Send** to copy an artifact and its versions to a server. The first time you use **Get**, it saves a private copy of the latest version on your computer. Each later **Get** adds a version to that copy. If both copies changed, you choose which becomes the latest and keep both versions. To read a Word, Excel or PowerPoint file in your local library, open it in another program.
- **Connect an agent.** In Settings, connect Claude Code, Codex or Cursor to the local library. Each connected agent has full access, including the ability to change and delete files, while the library runs. You can disconnect it in Settings.
- **Check for updates.** The app checks at startup and once a day unless you turn this off in Settings. On a Mac, Reslope can install updates if it’s in Applications. On Linux, open the release page to download the new package. [Update settings](apps/desktop/README.md#updates)

During Play, the app hides open comments and disables the Comments, Share and More buttons. Use the arrow keys to move through the slides and Escape to exit. Play stays inside the app window for now. The top bar, including your account name, remains visible. For a document on a server, you can use Play in a browser to hide the bar.

We tested on a recent Mac and on Linux with a virtual display. We haven’t yet tested macOS 13, daily use on a physical Linux desktop or an update between two published versions.

#### Phone app (separate build)

- **Follow links between artifacts in the app.** A link in a page or comment to another artifact on the same server opens with your current account. Go back to return to where you were. Share links and links to other sites still open in the browser.

### Fixed

#### Document reader

- **Return to the right page of a PDF in a folder.** Sending or reopening a comment used to take you back to the file list or the first page. The reader now opens the PDF at the comment, including for existing comments and older versions.

#### Server and phone app

- **Save a file after following a share link.** If you’ve commented through a link, you can save a file from the shared folder when you return in the phone app, as long as the link still allows it. The app checks the 50 MB limit before downloading. This fix needs both the updated server and a new phone build. [Download API](docs/API.md)

#### Phone app (separate build)

- **Read every comment at a shared pin.** The list stays beside the pin and fits on screen. In landscape, tapping the pin hides the keyboard without losing your draft. [Write a comment](docs/PHONE.md#write-a-comment)

## 0.4.2 (2026-12-29)

Reslope keeps your place when you turn a phone to read a document and marks comments edited after a reply. This release includes the server, web app and command line. The phone and desktop changes below require separate app builds.

### Added

#### Web app

- **See when a comment changed.** A comment now says “Edited after a reply” if its author changed the text after someone else answered.

#### Phone app (separate build)

- **Turn the reader sideways.** The page and controls fit around the camera cutout, and a reply you’re writing stays open. The rest of the app stays upright. [Find an artifact](docs/PHONE.md#find-an-artifact)
- **Read and comment side by side.** In landscape, comments, discussions and versions open alongside the page. Turn back to portrait to continue in the sheet with your text intact. [Find an artifact](docs/PHONE.md#find-an-artifact)
- **See where a discussion belongs.** Open the round button to show comment pins on a page. A picture marks an open discussion and a pen marks your draft. Tap a pin to open it or tap the page to hide the pins. [Write a comment](docs/PHONE.md#write-a-comment)
- **Find comments on pages with shared data.** The same button shows pins on these pages too. [Write a comment](docs/PHONE.md#write-a-comment)
- **Save a single file from an uploaded folder.** If you have download access, tap a file link, check the filename and choose where to save it. Files up to 50 MB are supported while online. If you switch apps during the download, the save prompt waits until you return. [Phone guide](docs/PHONE.md)

### Changed

#### Desktop app (separate build)

- **Signing out explains what you’ll lose.** The confirmation lists unsent comments and the pins and folders stored only in the app. It also appears when you sign out from an artifact’s account menu.

### Fixed

#### Server and web app

- **Keep your place in a document when you turn a phone.** The reader restores your position in PDFs, Word documents and slides on touch browsers, including during slide playback. It also keeps the page in place behind a dialog in the Android reader. The equivalent iPhone change requires a separate app update.
- **Keep reading on Android.** The server now helps the Android reader return to the same point in an artifact after a turn.
- **Short slide decks fill the width again.** The Android reader now resizes pages it already drew, so an earlier page’s width no longer leaves a blank strip beside the slide.
- **Linked pictures fit the phone screen.** On pages with shared data, following a picture link shows the whole picture. SVG drawings keep their existing behavior.
- **Search works in narrow windows.** Press Enter to close the sidebar and move keyboard focus to the results. Escape closes the sidebar when the search field is empty.
- **Covers appear in narrow desktop windows.** The library can show a preview even when an artifact has no saved cover. Phones still show a plain cover to save data.
- **A missing preview no longer leaves a blank card.** The library keeps the cover when the server fails to return the picture.
- **Clearer errors for unreadable documents.** For a damaged PDF, Word or PowerPoint file, Reslope suggests checking the file and its extension.
- **Failed pages retry automatically** when the server responds again.
- **Keyboard focus stays in the confirmation** when a concurrent edit means you have to confirm Delete or Restore again.
- **A missing artifact can explain what happened.** The message mentions that someone may have deleted it.
- **A new version produces one notice** while you write a comment. An edit waiting for that version keeps its margin.
- **Send stays visible in short windows** while you comment on the whole page.
- **Download prompts show the file ending.** If a filename contains a control character that can hide its ending, download the whole folder to get that file.

#### Web app

- **See the whole slide in landscape.** On a phone, Play fits the slide between the browser bars, including when you open a PDF inside a folder. If Play [opens one slide ahead after you narrow a desktop window](https://github.com/puroman/reslope/issues/978), press Left Arrow once to go back.

#### Phone app (separate build)

- **The iPhone reader remembers your position** when the layout changes after you turn the phone.
- **Reader buttons keep the page in place** on iOS 27. Tapping a control over an artifact could previously scroll back to the top.
- **The iPhone keyboard stays open** when you choose Edit from a comment’s three-dot menu while writing a reply. A [long press](https://github.com/puroman/reslope/issues/959) can still hide the keyboard.
- **The iPhone keyboard moves out of the way** when you open the full emoji list or finish answering the question about deleting a comment.
- **Android keeps the comment list in place** when you turn the phone upright. It used to jump to the end.
- **Emoji search leaves room for results on Android.** In landscape the title, handle and group headings move aside to keep the field and a row of matches above the keyboard.
- **Photos in comments keep their intended orientation.** Android 7 and 8 now apply the camera or editor’s mirroring and rotation before sending a photo. [Write a comment](docs/PHONE.md#write-a-comment)
- **TalkBack identifies buttons and headings** in Settings and other Android lists, so you can jump between groups.
- **Dark mode stays on when you turn an Android phone from one side to the other.** This applies on Android 12 and later when the app uses dark mode and the phone uses light mode.
- **The margins in landscape follow the adjacent page colors.** A dark header no longer paints dark strips down both sides.
- **Comments keep your new position after a turn.** If you scroll right away or send a comment, the app no longer jumps back to the previous position.
- **See the full first row of emoji search results** above the keyboard on an iPhone in landscape.
- **See the discussion again after turning your iPhone upright.** The sheet opens at full height while you edit a comment or write a reply, so the keyboard leaves room for the discussion.

#### Desktop app (separate build)

- **Back returns to the list you came from** even if someone deleted the artifact or made it private.
- **Enter and Escape work as soon as the new-version prompt opens.** The strip waits for your answer. The Comments button stays highlighted while the panel is open, and Share, Versions and Download disappear if you lose access.

## 0.4.1 (2026-12-28)

You can move the reader controls to any edge and open PDFs and text files directly from uploaded folders. This release includes the server, web app and command line only.

### Added

- **PDFs and text files open from the list of an uploaded folder or archive.** Until now only pages, pictures, video and sound did. Text files are shown as they are written, up to 2 MiB: notes, Markdown, tables as CSV, JSON, code. This also works in folders uploaded earlier. Hidden files such as `.env` and Office files still only appear in the list. ([details](docs/API.md#uploads))
- **A page in an uploaded folder can offer one of its files.** A link with the attribute `download` asks "Download file?" and saves that file. Until now people had to download the whole artifact. Hidden files such as `.env` are not given out this way. The phone app does not have this yet. ([details](docs/API.md#artifacts))
- **A line at the top says that the next page is on its way** when the server takes longer than a moment. Before, a click on an artifact gave no sign until the page was there.

#### Phone app (in development)

- **Publish a file from another app on your phone.** Share a page, PDF, Word file, PowerPoint file or archive to Reslope, and choose its folder and who can open it. It stays private until you let others in. Your server has to be on version 0.4.0 or newer. ([details](docs/PHONE.md#publish-a-file-from-another-app))
- **Answer comments on a shared link in the phone app.** A reply or mention there opens in the app and no longer in the browser. The app names the link, and only its readers see your answer. ([details](docs/PHONE.md#see-who-wrote-to-you))
- **Add pictures to a comment in the phone app.** Tap the picture button in the field and choose up to four photos. The app sees only those, and removes where they were taken before they leave the phone. ([details](docs/PHONE.md#write-a-comment))
- **Comment on a part of an artifact in the phone app.** Tap the new button beside the comment field, then the part you mean. The place stands above the field, and the comment appears there on the web too. Tap the place in a comment to see that part of the page. ([details](docs/PHONE.md#write-a-comment))
- **The phone app lists the comments that you began and did not send.** They stand above the comments of an artifact. A tap opens the discussion, or the new comment, with your text in the field, also if the discussion was resolved meanwhile. If you began it about a part of another version, that version opens. The cross discards a draft after a question. ([details](docs/PHONE.md#write-a-comment))
- **Change or delete your comment in the phone app.** Tap the three dots beside your name, or hold the comment. A changed comment says "edited", and a deleted one leaves its replies in place. If you may moderate the comments, you can delete those of others too. ([details](docs/PHONE.md#write-a-comment))
- **React to a comment in the phone app.** Tap the three dots beside the name, or hold the comment, and choose an emoji. The counts stand below the comment: a tap on one adds yours or takes it back. ([details](docs/PHONE.md#write-a-comment))
- **React with any emoji in the phone app.** The button after the six emoji in the menu of a comment opens all of them, in groups and with a search. ([details](docs/PHONE.md#write-a-comment))
- **You can like an artifact in the phone app.** Open the round button and tap **More**, then **Like**. It shows how many people like the artifact, and a tap on **Liked** takes yours back. ([details](docs/PHONE.md))
- **In the phone app, a tap on the place of a comment also opens the file or the version that it is in.** A part in another file of the artifact is no longer only named: the file opens at that part. If the page has changed since the comment, **Open version …** shows the part as it was. ([details](docs/PHONE.md#write-a-comment))

### Changed

- **The buttons on an open artifact are one group now.** The round button opens into a row with Comments, Share and the heart, and "…" lets the same surface grow into the menu. It rests at the right, can be dragged to any edge of the window and stays there, and scrolling or a tap on the page folds it. An older version, a draft or a retired artifact says so on the button itself. Back stands alone at the top left.
- **A single picture, video or sound that you upload opens by itself, under its file's name.** It used to be a list called "Files" with one line that did nothing. In a longer list, pictures, videos and sounds are now links.
- **A notification opens the usual reader**, with its comment open and on the version it was written on. Before, it had a bar of its own without Share, Versions or the way back.

#### Phone app (in development)

- **The controls of an artifact in the phone app stay together.** The round button grows into Comments, Share and More, and from there into the menu, at the place where you put it. Before, they appeared in three places. You can drag it while it is open too. The version and short messages are part of it, and **Latest** opens the newest version. ([details](docs/PHONE.md#find-an-artifact))
- **Comments in the phone app say when you may only read them.** Before, the field for a new one was just missing. ([details](docs/PHONE.md#write-a-comment))

#### Desktop app (in development)

- **A link into the desktop app now asks before it takes the place of a page with something unfinished.** You can leave the page or stay. Before, the link did not open, and you had to open it again.
- **The desktop app's panel takes the colour of the open artifact.** Its text stays readable on every colour. In the library and in the app's own screens the panel looks as before.
- **In the desktop app, the buttons of an open artifact are in the strip at the top.** Back, Comments, Share and More stand beside the account, and nothing floats over the page any more.
- **A server that was away comes back by itself in the desktop app.** The screen "This server can’t be reached" looks again every ten seconds. You no longer have to press "Try again".

### Fixed

- **An open page closes when its reader loses access.** After an artifact was made private or deleted, or its link ended, the page stayed readable until it was loaded again. It now closes by itself. Whoever is writing a comment keeps the text to copy it, and the page behind it is covered.
- **A comment being written stays when comments are turned off.** The field used to go away with the text, or offered a Save that could not work. It now says why nothing can be sent, and goes on once comments are back.
- **"Copy your text before you leave" can be read in full.** When an artifact is closed to somebody who is still writing a comment, the comments covered the end of that line in a window narrower than about 1280 pixels. The line under the text now says the same instead of "Your draft is preserved".
- **A double click in an artifact no longer answers a question of the reader.** When an artifact asks to open a link or to save a file, the confirming button waits for half a second. Cancel works at once.
- **A comment that was sent no longer comes back as a draft.** This happened if you left the artifact before the server
  had answered, opened it again and wrote something else.
- **The page says when a change was lost because you were signed out.** An upload, a comment or a new name was refused without a word, and the sign-in page came.
- **A dialog no longer acts on what is long out of date.** When someone else renamed, published or deleted meanwhile:
  - Rename shows the title that was saved in between, for artifacts and for folders, and asks before it replaces it.
  - Delete and Restore ask once more when a new version came in between.
  - Moving an artifact says where it came from and what its folder is called now. Share and Move show the new names.
  - A deleted artifact is called "no longer available" everywhere, and not "site not found".
- **An open page gets its new title** as soon as you come back to it. It used to need a reload.
- **Versions is read again each time it opens,** also on the page of an older version.
- **A new version no longer shuts out people who comment through a share link.** If you wrote through a link that follows the newest version, you can come back without the link after somebody publishes again. A link to one fixed version still opens only that version, and changing or revoking a link still ends this at once. ([details](docs/COMMENTS.md))
- **A new version no longer interrupts a comment.** Whoever is writing goes on in the same field. Reslope says that there is a new version, and takes the text there when they ask for it.
- **A comment sent again is there once, also after a new version.** If the answer to a comment or reply got lost, sending it again gives you the one that was saved, even if you may no longer write there. Before, the phone app could post it a second time when the artifact got a new version in between.
- **A reply is not lost when its link moves on to another version.** Its text is offered there again, and goes on as a comment on the whole page once you open it.
- **A notification whose discussion cannot be opened gives better advice:** read the discussion through the link you were sent. It used to send you back to the same message.
- **A new version uploaded while somebody renames the artifact** shows the new title in the second question.
- **A page without a `<head>` tag looks in Reslope as it does on its own.** Browsers ignored its doctype and drew it by the rules of old pages, so sizes, distances and pictures could be off. Such an artifact can look slightly different from before, although nobody changed it. In the phone app it also keeps the light or dark theme it chose. ([details](docs/ARTIFACT-RUNTIME.md#where-a-page-runs))
- **Links to files the reader cannot display now explain how to get the file.** You can return to the folder or download the whole artifact.
- **The space around an artifact matches more pages.** A page can paint its background with a gradient, on one element over the whole page, or in a colour such as `oklch()`, which Tailwind uses. The space around it now has that colour. It was white before.
- **Back brings the library to where you were.** Before, it began at its top again after every artifact. A new page, search or folder still begins at the top.
- **A search says where it looked.** In a folder or in "Shared with you" it said "No artifact matches" although the library had it. Now it names the place, and "Search everywhere" keeps your word and looks in the whole library.
- **The line at the top stays until the artifact is there.** Before, it ended too early, and with a slow server the reader was empty for seconds.
- **The dark theme opens an artifact without a white flash.**
- **In Rename, what you typed stays when the keyboard comes back to the title.** Before, all of it was selected again, and the next letter replaced it.
- **The open library shows what is new by itself:** what your agent publishes, and your own upload as soon as it is ready. It waits while you have scrolled or have a menu open, so nothing moves under you.
- **The reader's Back leads to the same place in the library.** It used to begin at the top again.
- **Back from a notification leads to where you opened it.** It used to lead to "All".
- **"Search everywhere" leaves the keyboard in the search field.** It used to be nowhere.
- **The word "Deleted" goes when you open the next artifact.** It used to stand over it.
- **Pictures in a comment keep the order in which you chose them.** It no longer matters which one arrives first, or
  whether one has to be tried again. The order in a sent comment needs the new server. With an older one, a sent comment
  still shows its pictures in the order in which they arrived.
- **Choosing a place for a comment works with the keyboard, and leaves no stray mark on a phone.** Enter on a link or a button chooses it. A finger that scrolls while you choose marks nothing. ([details](docs/COMMENTS.md))
- **Editing a comment goes on after its last letter.** The caret used to stand before the first one.
- **Back leads to the last list also after a link from another app.** An artifact opened that way into a window that showed a search or a folder led back to All.
- **A slow PDF or Office document says that it is opening.** The window stayed empty until the first page was drawn.
- **Deleting an artifact leads back to where you opened it.** Reslope returns to the same folder, page and place in the list instead of the top of All.
- **Ctrl+K always puts the cursor in Search.** It also works when the narrow sidebar was closed, and while a message such as "Deleted" is on the screen.
- **A picture, video or sound can be replaced directly.** Upload new version takes a file of the same kind, without a ZIP around it.
- **The line that asks for a place to comment stays beside the docked comments.** Its first words were cut off in a narrow window.
- **The notice about a new version keeps its close button in the corner.** It no longer drops to a line of its own.
- **The comments close right after you post one.** A press on Close or Escape was lost until the list had been read again.
- **No label lies over an artifact any more while the mouse rests on it.** Screen readers still hear its name.
- **The reader says "Pinned", "Unpinned" and "Deleted" when it is done.** It used to go back to the library without a word.
- **Enter uploads in "Upload this file?".** The keyboard used to be on the X, so Enter closed the question.
- **Download says in one sentence what you get for this artifact.** It used to explain archives, folders and documents for a single page too.

#### Phone app (in development)

- **Artifacts follow light and dark mode in the phone app.** An artifact that changes its look only by the reader's `data-theme` stayed light on a dark phone. It now follows the phone, also while it is open. One that chooses its own theme keeps it. ([details](docs/ARTIFACT-RUNTIME.md#where-a-page-runs))
- **The phone app notices sooner that you may not open an artifact any more.** If only a shared link still shows it to you, Share, Versions and Keep offline go as soon as the server refuses one of them. If the artifact is gone for you, its offline copy goes when its page says so, not up to an hour later. Without a connection every copy stays.
- **A new version no longer closes the comments of a shared link while you write in the phone app.** Your text stays, and
  one tap opens the newer version with it, for the readers of the same link. This needs the new server. ([details](docs/PHONE.md#see-who-wrote-to-you))
- **A message from an artifact closes when the iPhone app shows another screen.** It used to stay over the new screen
  until you answered it. The artifact gets the same answer as from "Cancel".
- **Android's Back leads from a comment to the list of comments.** It closed all of them. From the list it closes them, as before.
- **The round button over an artifact is at its place at once in the phone app.** It flew in from the left edge when an artifact or another version opened.
- **The phone app tells the truth about a comment that is on its way.** A reply that was sent while you left the artifact no longer comes back in its field, and what you change in it meanwhile is what goes out if the server refused the first text. On an iPhone, a comment whose last word is corrected as you tap Send no longer stays in the field. A comment that was not sent says so also after you closed the comments. "Some replies didn't load" goes away once the app asks for them again. On an iPhone, the list no longer shows for a moment when a tap on a place closes the comments.
- **The clock can be read above a full picture in the phone app.** Over a white artifact on a phone in dark mode, the icons at the top were dark on the dark background of the picture. They now follow the background.
- **A new version no longer closes the comments while you write in the phone app.** Your text stays in the field, and the app offers the newer version. One tap opens it with your text. ([details](docs/PHONE.md#write-a-comment))
- **The phone app offers Keep offline and Pin in an artifact that you opened from a notification.** They were missing until you had opened it once from the library.
- **A notification no longer covers your offline copy with comments that never load.** Without a connection the phone app shows the copy. The comments open once you open the artifact from your server. ([details](docs/PHONE.md#see-who-wrote-to-you))
- **On an iPhone, an artifact that begins with a picture goes on behind the clock.** There was a white band above it, and one at the bottom of the screen.
- **Signing out in the phone app deletes what you opened and searched for in every case.** An artifact opened at the same moment could leave its title on the phone.
- **On Android, the strip under the three buttons has the color of the open sheet.** Comments in dark mode over a light artifact had a light strip.
- **Android's clock can be read above open comments.** With a white artifact on a phone in dark mode, the icons at the top were white too while the comments or the versions were open. They now follow the page, as they do without them.
- **A tall picture in a comment no longer begins under the phone's clock.** Over the whole screen it first fits between the clock and the bottom of the screen. Enlarged, it can still use all of the screen.

#### Desktop app (in development)

- **The desktop app's library on this computer no longer offers "Shared with you" and "Public".** Nothing can ever be there.
- **The desktop app asks before you quit in the middle of an upload.** It asks only when a page has something unfinished, and says on which server. Quitting from the Dock and logging out do not ask.
- **Reload page in the desktop app asks before an upload or a comment is lost.** It asks only when something on the page is unfinished.
- **A comment that you are writing is still there after the desktop app quits.** It stays on this computer, for your account only, until you send it, sign out, or leave it alone for a week. A crash can cost the last seconds.
- **Open a copy after removing its account.** When you get the same artifact with another account, the desktop app can now open the copy already on your computer.
- **Skip the right Office version.** If another Office file is too large after you skip the first one, Send shows the number of the version it will skip.
- **Choose a server with the arrow keys.** Keyboard focus stays on the selected server in Send.
- **Get changes when you can only view an artifact.** The desktop app explains how to get the server version and save yours separately without asking which version to send.
- **Keep a transfer going.** The progress message explains that you can dismiss it while Reslope stays open.
- **In the desktop app's library on this computer, Share says that nobody else can open the artifact.** It leads to Send to a server instead of a link that works nowhere else, and an upload there no longer names administrators.
- **The desktop app no longer speaks of a new tab when a page links to another site.** The app has no tabs, so the button now says "Open link".
- **A comment that you are writing survives a crash of the desktop app also after you switch to another account.** Before, only the account on the screen was safe.
- **Adding a server in the desktop app says what is really wrong.** A busy server is called busy, with the time to wait, and no longer "not a Reslope server", also in the phone app. An old message goes away as soon as you change the address, and an empty address gets a hint.
- **Signing in tells you where it is.** The app says that it opened your browser only once it has, and that the link is copied. On Linux without a password store, it says what to set up.
- **Settings in the desktop app list your agents again when one agent's file cannot be read.** Before, that one file hid all of them. The log now says which file it is.
- **The window about Get and Send stays closed in the desktop app.** It could come back for a moment after you closed it, and your next press on "Send to a server" was then lost.
- **"Connect an agent" in the library on this computer opens the right place.** The desktop app shows that part of Settings at once. Before, it sent you to a browser page that said "Library locked".
- **Questions of the desktop app stand in one place.** They open in the middle, as in the browser, and at the bottom of a narrow window. A link that could not open has a Close button.
- **Every way out of a page in the desktop app asks before a title that you are typing is lost.** Back and Forward in the menu bar, their keys and the buttons at the side of the mouse took it away without a question.
- **In the desktop app, the edge of a text field is easy to see.** It has the same colour as in the browser.
- **The keyboard stays with the page in the desktop app.** Search with Ctrl+K works right after you rename an artifact and go back, and C pins the next comment after you resolve one.
- **The desktop app sends nothing to the address of your local library once it has ended.** A request that was still waiting while the app quit could reach another program that had just taken the address, with the session of the library.
- **The library stays in the desktop app when its session ends while it looks for news.** Before, it could go for a moment, and with it the message that an upload had failed.
- **The desktop app says once why the library on your computer did not start.** The screen no longer repeats its title.
- **The desktop app speaks of your library when it starts, not of your computer.** Settings also says when a session has expired.
- **A link to a comment opens in the desktop app.** Before, the app said that it could not reach the server, unless the artifact was already open.
- **"Reload page" works while a discussion is open in the desktop app.** Before, it did nothing then.
- **A server that you remove from the desktop app leaves nothing behind.** The next start deletes its folder, and a download from it that was just beginning is refused.
- **A second start of the desktop app with `--server` opens that server in the app that already runs.** Before, the second start ended without a word.
- **Tell servers with the same name apart when sending.** The desktop app shows their addresses in the list, on the Send button and when you choose between linked copies.
- **The desktop app keeps your theme when you sign out.** Now and then a sign-out in the page also reset how the interface looks.
- **Every server and account stays in view in a small window of the desktop app.** Send no longer hides the place that you choose, and it names the account when two are on one server. A long title leaves room for the buttons, and a notice no longer covers one. The buttons under a longer text stay in view.
- **The desktop app is clearer in small places.** Enter now gets an artifact in the window "Get to This Mac". "Send to a server" says why it asks for a server first. The question before you leave a page no longer says that a comment is lost, because the app keeps it.
- **A crash of the desktop app costs less of a comment.** Before, half a minute of typing could be gone. Now it is a few seconds.
- **The desktop app's strip is easier to read.** The keyboard's ring can be seen on every colour, the open menu's part goes together with the menu, and a long server name is cut only when there is no room for it.
- **The desktop app says clearly what your own library does.** It no longer says that your computer stopped when only the library did, tells a failed start from a stop, and no longer shows the steps of a start while the library is still stopping.
- **On Linux, the desktop app tells you to keep its window open for a connected agent.** Closing it ends the app there, and the agent could not reach the library any more.
- **The desktop app says who can open what you send.** Before the first transfer it now names the administrators of the server too. The page of a server compares an artifact with the copy on this computer each time you open it, and does not say "Same on both" when it could not ask.
- **The desktop app no longer drops a link from the browser in silence.** While you add a server, a notice says that the link was not opened, and what you typed stays.
- **Two servers with the same name can be told apart in the smallest window.** Their address stays in the panel, and the name gives way first.
- **A title that you are typing is no longer lost when a link opens another artifact on that server.** The desktop app asks first. In the browser, closing or reloading the page now asks first.
- **The desktop app remembers your choice about updates also when you quit right after it.** The switch now moves only when the choice is saved.
- **The keyboard no longer gets lost while a sign-in in the desktop app waits for the server.** It waits on the title, and goes to the button as soon as there is something to press.
- **Buttons in the desktop app show when they have to wait.** That is so right after a link from the browser, while an agent is being connected or disconnected, and while the app looks for updates. Before, a press did nothing and nothing said why.
- **F6 in the desktop app always finds a button to go to**, also while a slow start or a sign-in is on.
- **You can select addresses, the path of your data folder and error messages** in the desktop app, for example to send them to somebody.

## 0.4.0 (2026-12-27)

Tokens and sign-ins can be limited to reading, apps can publish privately first, and the API says "artifact" and "workspace". The addresses from before 0.3 are gone: update the command line on every computer to 0.3 or later before you upgrade the server.

### Breaking changes

- **The API addresses from before 0.3 are gone.** `/api/sites/…`, `/api/me/sites` and other addresses without a version answer `410` and name the new address. **Before you upgrade:** update the command line on every computer to 0.3 or later, and change your own scripts to `/api/v1/…`. ([where each address went](docs/API.md))
- **The agent tool names `reslope_get_site` and `reslope_rollback` are gone.** They are `reslope_get_artifact` and `reslope_restore_version` since 0.2. **Before you upgrade:** change prompts and scripts that call the old names.

### Added

- **Sign in to only read.** `reslope login --read-only` keeps a sign-in that changes nothing, for example for an agent. `reslope tokens create --read-only` makes such a token for another program. ([details](cli/README.md#your-tokens-apps-and-notifications))
- **The command line knows tokens that can only read.** `reslope tokens list` and `reslope whoami` say which access a token has. A command that would change something exits with 3 instead of 1, and says why. ([details](cli/README.md#your-tokens-apps-and-notifications))
- **The unreleased desktop app brings an artifact from a server to your computer.** Choose "Get to This Mac" in its menu. The newest version comes as a private artifact that you can open without internet, and later the app says when there is a newer one. ([details](apps/desktop/README.md))
- **The unreleased desktop app gets newer versions from a server.** When someone adds a version to an artifact that you sent, its card in your library says "Newer on Acme". Choose "On Acme" in its menu, then "Get newest version". If both sides changed, you choose which one to keep, and "Take theirs" saves yours first. ([details](apps/desktop/README.md))
- **The unreleased desktop app sends artifacts from the library on your computer to a server.** Choose "Send to a server" in the menu of an artifact. It is private there until you share it. Later, a word on the card says when changes are not sent, and only the new versions go. If the server refuses a version for its size, you can skip that one. ([details](apps/desktop/README.md))
- **The unreleased desktop app says when your library takes long to start.** After half a minute you can read the log or restart it, and nothing is lost if the database was still repairing itself. ([details](apps/desktop/README.md))
- **The unreleased phone app opens a notification at its comment.** A tap brings the artifact with the discussion and marks the comment in it. Back returns to your notifications. ([details](docs/PHONE.md#see-who-wrote-to-you))
- **Your own app can ask where a notification leads.** `GET /api/v1/notifications/<id>` is now a public address and stays as described. ([details](docs/API.md#open-a-notification))
- **The unreleased phone app marks notifications as read.** Swipe one to the right, or choose "Mark all as read". A dot on the bell says that something is unread on any of your servers. ([details](docs/PHONE.md#see-who-wrote-to-you))
- **The unreleased phone app lists your notifications.** The bell in the library shows who mentioned you and who replied to you, from all your servers in one list. ([details](docs/PHONE.md#see-who-wrote-to-you))
- **Keep an artifact offline from the library of the unreleased phone app.** Hold a card, or tap its three dots on Android, and choose "Keep offline". A mark shows which ones are on your phone. ([details](docs/PHONE.md#read-without-a-connection))
- **Read an artifact without a connection in the unreleased phone app.** Choose "Keep offline" behind the three dots of an open artifact. It then opens from the phone when your server cannot be reached, and the button says "Offline" with the version. Signing out deletes the copies. ([details](docs/PHONE.md#read-without-a-connection))
- **Keep documents offline in the unreleased phone app.** PDF, Word and slide files can now be kept too, and open without a connection. ([details](docs/PHONE.md#read-without-a-connection))
- **Find your offline copies in the unreleased phone app.** Without a connection the library lists what you keep, even if you have just opened the app. "Offline" in the menu at the top shows every copy with its size, and you can update or remove it there. Settings has a limit for all of them. ([details](docs/PHONE.md#read-without-a-connection))
- **A page can open the comments in the unreleased phone app.** If an artifact has its own button for a comment, tap it to write one about that place. The place stands above the field, and one tap makes the comment about the whole artifact instead.
- **A page can publish its next version in the unreleased phone app.** If an artifact has its own button for saving changes to itself, it now works here too, for people who may edit it. You stay on the version that you were looking at, and the round button takes you to the new one. ([details](docs/PHONE.md))
- **A page can save a file in the unreleased phone app.** If an artifact offers a file, such as a table as CSV, tap its button. The app shows the name and size and asks first. Then you choose where the file goes. ([details](docs/PHONE.md))
- **Open a picture in a comment full screen in the unreleased phone app.** Tap it, then pinch or tap twice to read small print. After you send a new comment, the list now scrolls up to it.
- **A program can sign in with a code to read only.** It asks for `"scopes": ["read"]` at `POST /api/v1/device/start`, and the page that allows it says so. The token does not end, and you can revoke it in Settings.
- **Apps can publish privately first.** With `start=private` nobody else can open a new artifact until its owner chooses who can, whatever the workspace gives new artifacts. The phone app will use it for files from other apps. ([details](docs/API.md#what-a-server-can-do))
- **A personal token can be limited to reading.** Send `"access": "read"` to `POST /api/v1/me/tokens`. Such a token reads what you can read, also with the tools of an agent, and changes nothing. Settings, Apps and tokens, has the choice for a new token and shows which tokens can only read. The unreleased desktop app follows.

### Changed

- **The API says "artifact" and "workspace".** Answers have the new names beside the old ones, such as `artifacts` beside `sites` and `workspaceId` beside `tenantId`, and requests take either. Workspaces are at `/api/v1/workspaces`; `/api/v1/tenants` still works. The old names stay for this release. ([all names](docs/API.md))

### Fixed

- **A firewall no longer signs you out of a server.** If something between you and the server blocks the sign-in, the unreleased desktop and phone apps now say that they can't reach the server, and you stay signed in. ([details](packages/connections/README.md))
- **The unreleased desktop app sends more reliably after an interruption.** A page with a very long title can be sent, a version with too many folders can be skipped, a failed upload can no longer turn up later as a second copy, and a version that arrived late is recognised as yours.
- **The first Send of the unreleased desktop app takes an Office file of up to 24 MB.** Above about 18 MB it was refused, because the file travelled packed into text, which makes it a third larger. A server with this release takes the file as it is; an older server keeps the old limit.
- **A page that offers itself as a download.** The file no longer has the server's scripts, the visitor's theme or the address the page was opened at. That address could show the artifact to whoever got the file, for up to 30 minutes.
- **A page that saves itself.** A page that publishes its own HTML no longer stores the server's scripts, the address it was opened at or the reader's theme with it. Before, the next version could not publish again.
- **The unreleased phone app closes a page that you may not open any more.** If an artifact is deleted or no longer shared with you while you are in another app, its page goes when you come back. Before, it could stay for up to half an hour.
- **Settings with large text on a phone.** The names of apps, tokens and uploads stay readable: "Revoke" stands below the name, not beside it.
- **Signing in with large text on a phone.** The sign-in page and the other pages with one question no longer stick out of the screen.

## 0.3.12 (2026-12-26)

Links inside PDF, Word and PowerPoint files work. What you save goes to the account you opened the page with, a published version no longer changes afterwards, and the web app is easier to use with large text and with the keyboard.

### Added

- **Links inside a PDF work.** A link to another page goes there, and a link to a website asks before it opens in a new tab. The whole link takes the tap, on Android too. This also covers Word and PowerPoint files, and documents published earlier.
- **Comment on an artifact and reply to comments in the unreleased phone app.** Type @ to name somebody. What you have not sent yet stays on the phone and is there again when you come back.

### Changed

- **The unreleased phone app opens every artifact itself.** Artifacts that use connectors or offer downloads no longer go to the browser, and you can refresh a connector's data from the page. The browser opens only when you tap **Open in browser**. On an older server an artifact opens without its shared data and says so. ([details](docs/PHONE.md))

### Fixed

- **What you save goes to the account you opened the page with.** If you signed in as somebody else in another tab, an upload or a change in the old tab could be saved for the new account. It is now refused, and the page loads again for the account that is signed in.
- **Two tabs can no longer undo each other's choice of who can open new artifacts,** not even at the same moment. `PUT /api/v1/me/sharing/preferences` takes the `revision` you read as `expectedRevision`. ([details](docs/API.md#choose-a-sharing-default))
- **An address that moves to another account takes its access along.** If this happened just while someone added a member, created a workspace or gave an artifact to a new owner by address, the old account got the access. ([#647](https://github.com/puroman/reslope/pull/647))
- **A published version no longer gets a file afterwards.** If a tool finished an upload in parts while one of its files was still on its way to storage, the file landed in the version that was already published, and the size limit did not count it. Such an upload now stays open and names the file it waits for.
- **An edit no longer drops files.** An upload in parts could give an artifact that is a single page more files, and the next edit then kept only the page. Now every edit keeps the other files.
- **A comment tells only the people whose names are in it.** After you changed @Ann to @Anna by hand, Ann was still told. Choosing Anna in place of Ann kept the comment from being sent.
- **A comment you erased is not posted.** If a comment got no answer from the server and you emptied the field and wrote something else, the erased text went out first.
- **The page no longer reloads for ever** when the server's answers disagree about who is signed in. It says so and offers another try.
- **Return goes back to the page you were opening.** After a comment on a page that was still loading and then one on an older version, "Return to current version" opened the first page.
- **The keyboard stays in the comments.** When an open comment went away by itself, the next Tab started outside the panel.
- **A screen that fails says so in plain words.** A fault while a screen was drawn left a white page with the browser's error and file names. Now it is the page "Could not load this page" with "Try again".
- **A deleted comment's pin goes at once.** Readers who had the artifact open still saw its text on the pin for up to 20 seconds, or longer without a connection.
- **Links between artifacts stay in the unreleased desktop app.** A link to an artifact of another server in your list opens there, not in the browser. A link that asks for a new tab, such as one in a comment, opens in the app, where nothing happened before. ([details](apps/desktop/README.md))
- **Load more with the keyboard.** In the notifications, the comments and the replies, the keyboard goes on with the first new entry.
- **Versions with the keyboard.** Tab stays inside the list of versions, and no longer stops at a place that cannot be seen.
- "Skip to content" shows above an open artifact.
- **Back to collection** returns to the search and the folder you came from.
- **Share** on a link that was withdrawn says so, and no longer copies it.
- A broken answer about the likes no longer looks like zero likes: the button offers to load them again.
- **Large text on a phone.** With text twice as large, the bell and the menu under your picture stay on the screen in the library, and the title stays readable. The buttons move below it.
- **Turning a phone with a menu open** no longer makes the whole page small.
- **Comments on a phone:** the lower edge of "Add comment", "Search" and "List options" no longer opens the tab below them.
- **The Back circle** in an open artifact grows with the text, so its arrow no longer hangs out of it.
- **A phone 320 px wide shows the whole word "Public"** to a visitor. The button beside it now says "Sign in" there.
- **Old versions in S3 history stay usable when you lower `MAX_FILE_BYTES`.** Restoring, editing, downloading or copying one with a larger file was refused with 400. The limit still applies to every new file.
- **A very large page can become small again.** A page over the request limit is stored as a folder with one file, and a pasted page or a single HTML file was refused as its next version. It is accepted now and keeps the file name, so links still open. ([details](docs/API.md))
- **Links in a PDF** to a page that the file does not have are no longer shown as links.
- **The public list opens faster on a server with many public artifacts.** It asked the database several questions about every artifact; now it asks the same few however many there are.
- **The menu for who can open a link fits a small phone.** On a screen 320 px wide it stuck out by 5 px and the page could be moved sideways.
- **Upload a new version of a large page.** The button for the next version now also takes an HTML file when the artifact is one page that was too large for a single request.
- **Uploads never guess who can open the page.** If the server's answer about the access cannot be read, the upload waits and offers another try.
- **A double tap on Upload** no longer closes the notice that says why the upload failed, or presses what appears in its place.
- **The account menu works with the arrow keys** and closes when the focus leaves it, like every other menu.
- **A comment that cannot take another picture says why.** Too many pictures wait in comments that were not sent; it used to say only that the upload failed.
- **Turning the phone with the menu of an artifact open** no longer leaves a strip at the right in Chrome.
- **A new version that was refused because access had changed** no longer stays in the list of failed uploads.
- **Pages without shared data no longer ask the server for it.**

## 0.3.11 (2026-12-26)

Uploads now open only to the people named in the question before them, also when access changes at the same moment. The old command names of the command line stop working and name their replacement.

### Breaking changes

- **The old command names of `reslope` no longer work:** `visibility`, `share`, `revoke-share`, `rollback`, `official`, `ls`, `list`, `search`, `rename`, `description` and `move`. Each stops with exit code 2, changes nothing and says the new name, such as `reslope access` for `visibility`. Scripts that use one need the new name; the guides for agents have had them since 0.3.10. ([all new names](cli/README.md#renamed-commands), [#22](https://github.com/puroman/reslope/issues/22))

### Added

- **Agents can use the library of the unreleased desktop app.** Connect Claude Code, Codex or Cursor in its Settings, and disconnect it there again. A connected agent can read, change and delete everything in the library while the app is open. ([details](apps/desktop/README.md#running-a-library-on-this-computer))
- **`expected_access` for uploads.** An app can name the workspace and the audience that a person agreed to, and the server publishes a new artifact only for them (server feature `expected-access`).
- **The unreleased phone app shows the comments of an artifact.** A number on the controls says how many are unread. Tap "Comments" to read them, with their replies and pictures, and the resolved ones. Resolve a comment when it is done, or open it again. Answering comes later.
- **The unreleased phone app shows artifacts with shared data.** Vote in a poll or edit a list with others, and see their changes while it is open. If your server is older than this version, such an artifact still opens in the browser. ([details](docs/PHONE.md))

### Fixed

- **An upload opens only to the people it names.** If the access of new artifacts was changed in another tab, the question before an upload still promised the old one. The server now refuses such an upload, and the web app asks once more with the new answer. If it cannot find out who will be able to open the file, it says so and waits.
- **A new version goes only to the readers you saw.** The upload question for a new version named the access that the artifact had when the page was opened. It now reads the current access, and if somebody changes it before the upload is done, nothing is published and Reslope asks again.
- **Nobody agrees to other readers by accident.** When the access of new artifacts had changed since the upload question opened, the second tap of a double tap on Upload, or a key held down on Try again, could answer the new question before anybody read it. Upload now waits for a second there, and the question begins with who can open the artifact. The same holds when someone published a newer version meanwhile.
- **Disabling an account also ends an app approval that was not used yet.** Before, an app approved just before the account was disabled could still sign in if the account was enabled again before the approval ran out, which takes one to ten minutes. ([details](docs/APP-SIGN-IN.md))
- **Changing who can open new artifacts no longer undoes a change from another tab.** The setting shows the other change first and asks you to choose again.
- **Pin or move several artifacts in a row.** A second card no longer has to wait for the first one, and its change is no longer dropped.
- **A download that does not start can be cancelled.** Its dialog used to stay until the server answered.
- **Comments come back by themselves after a short failure.** The reader looks again within seconds, and a link to a discussion says when it could not be loaded.
- **A comment you began before a new version can still be finished.** People who can comment but not open earlier versions got an error page when they opened their draft. It now opens on the version they are reading.
- **The sidebar and the search open again with a larger browser font.** On a computer, with a font of 20 px or more, the button and `/` did nothing.
- **Large text fits on a phone.** The sidebar leaves room to close it, notifications and roles in Share go below the text when there is no room beside it, Share uses the whole height of a phone on its side, and the account menu scrolls.
- **An open sidebar keeps the keyboard,** and the progress of an upload no longer covers it.
- **A long name in the title of a dialog wraps** instead of being cut off.
- **Links that led nowhere say where to go.** An address with a page that the artifact does not have now names that page and offers the start page. Old links into the agent guide open the part they name, and every heading there has a link of its own. On a small phone, the buttons above a PDF stay inside the screen and are large enough for a finger.
- **Long names stay inside the screen.** After a search, or in a folder with a long name, the buttons above the library shrank to dots on a phone. A long search term, file name or folder name now wraps where it ran out of its card. The name of the newer artifact no longer pushes the bar of a retired one over Back.
- **A tap on the handle of the comments no longer resolves or opens a comment.** On a phone the tap also reached what came under the finger.
- **Send stays on the screen** under a comment of many lines and under pictures that could not be uploaded. The comments grow with the text, and a long text scrolls inside its field.
- **Undo goes away** when the resolved comment was opened again another way.
- **The choice of reactions is solid,** so the artifact and the comments no longer show through it.
- **Counts and news over an artifact are whole on an iPhone.** Safari cut the numbers of likes and comments in half. The notice about a new comment, like or version ran out of its card, and the artifact showed through it. The three dots of the round button are in the middle again when it has a number.
- **The reader's bar and comments work with text twice as large.** Buttons no longer cover each other or leave the panel, and the banners for choosing a place and for an older version keep their actions.
- **The preview of new comments counts all of them.** It used to count only those that were loaded. On a touch screen the time of a comment is no longer cut off.
- **Notices in the reader tell one story and stay out of the way.** Your own upload is announced once. On a phone, a new version is announced at the top while comments or an upload are open, so Refresh no longer sits over the comment you are writing.
- **Restoring a version whose answer was lost no longer adds it twice.** The reader looks whether the new version is there before it offers Restore again.
- **A pin that could not be saved says so.** So does a picture with a long name in a comment: the error, Try again and Remove stay on screen.
- **Large text on a small phone.** The comments show their list again instead of a thin strip, Resolve and Comment options no longer lie under Close, and the message about an older version stays inside the screen. While you choose a place for a comment, the buttons below make room for the artifact. The notice about a new version waits until the comments close.
- **A broken link inside an artifact** opens a page that says so and leads back to the start, instead of an empty one.
- **Small things that misled.** Folder and token names stop at their limit while you type, and are no longer cut after Create. Grid or List stays as you chose it after opening an old bookmark. Copy says when the browser refused it. Settings say when the signed-in account changed. A discussion you cannot open no longer claims that it belongs to a share link.

## 0.3.10 (2026-12-26)

The unreleased phone app opens artifacts, documents and earlier versions directly. Private artifacts now give the same response as unknown ones in more places, uploads stay in their workspace, and the command line handles link tokens, retries and damaged connection files more carefully.

### Added

- **The unreleased phone app opens artifacts itself.** Tap one in your library to see it on the whole screen. **Settings** also lists the app's license and the licenses of its parts. ([details](docs/PHONE.md), [#35](https://github.com/puroman/reslope/issues/35))
- **An artifact in the unreleased phone app has its own controls.** Tap the round button to go back, share the artifact, pin it or open it in your browser. Drag it along the side if it covers something. ([details](docs/PHONE.md))
- **The unreleased phone app shows documents.** A PDF, a Word file or a slide deck opens on the whole screen like every other artifact. A file that the server could not turn into pages still opens in the browser. ([details](docs/PHONE.md))
- **The unreleased phone app shows the versions of an artifact.** The round button says when you are looking at an older or the official version. Tap that, or **Versions** under **More**, to open another one. **More** also says who can open the artifact. ([details](docs/PHONE.md))
- **An app can put its own page around an artifact.** The artifact leaves room for the phone's clock and goes on under a renewed address without a reload. ([details](docs/API.md#show-a-version-in-an-app))
- **A document fills the web view of an app.** The address from `preview-address` shows it without a toolbar and download links, in light or dark. `uses` has `downloads` if the file can only be downloaded. ([details](docs/API.md#show-a-version-in-an-app))
- **`reslope comments add --quote` takes any passage as the page shows it.** That includes punctuation next to bold words and links, and words with formatting inside them, such as H₂O with a small 2. A passage beside a button is no longer marked in the wrong place, and the title of the browser tab does not count. The server checks the passage when it writes the comment, so it needs this release. With older servers the command works as before. For other clients this is `uniqueQuote` in `POST /api/v1/artifacts/<slug>/comments`. ([details](docs/COMMENTS.md#where-a-comment-points), [#347](https://github.com/puroman/reslope/issues/347))
- **The server says how long to wait after too many requests.** When a rate limit of the API, `/oauth/token` or `/mcp` refuses a request (429), `Retry-After` has the seconds until it lets the next one through. The desktop app and the command line go by that time. Before, the app took a minute. ([#147](https://github.com/puroman/reslope/issues/147))
- **The API description is complete: publishing, sharing, comments, accounts, workspaces, administration and the rest.** `bun run generate:openapi` now lists the parameters, bodies, answers and errors of every operation, for programs that generate a client. ([API](docs/API.md#public-addresses), [#173](https://github.com/puroman/reslope/issues/173))

### Changed

- **The command line stops when it cannot read its list of connections.** Before, it used the files of earlier versions, and could send a saved sign-in to another address on the same host. `reslope login` now also looks at the list before it opens the browser, and ends the new token on the server if it cannot be stored. `RESLOPE_TOKEN` and `--anonymous` still work. ([details](cli/README.md#several-servers-and-accounts), [#109](https://github.com/puroman/reslope/issues/109))
- **A workspace's record names the personal token behind every change,** also for publishing, the main link, comments and data. It also shows when a person ends a personal token, disconnects an app, or changes an artifact's access level or comments. ([API reference](docs/API.md#give-a-token-extra-powers), [#255](https://github.com/puroman/reslope/issues/255))
- **`reslope login` says when an earlier sign-in still works.** Signing in again leaves the earlier token valid on the server, because another machine may use a copy of it. The command now names the command that ends it. If you stop `login` with Ctrl+C, it says where to end a token that you had just approved. ([details](cli/README.md#several-servers-and-accounts), [#289](https://github.com/puroman/reslope/issues/289))
- **`reslope` says when a server does not let your account in.** If the sign-in rules of the server exclude the account of a good token, commands say to ask an administrator instead of to sign in again, which would not help. They exit with 3 and `token_not_admitted`, and extra powers stay stored. `logout` no longer says that such a token has ended. ([exit codes](cli/README.md#exit-codes), [#501](https://github.com/puroman/reslope/issues/501))
- The comments have fewer controls. The list options hold the order, the place of the panel, the pins and "Mark all read"; the filters by version, discussion, author, mentions and own comments are gone, and "Answered" shows only when there can be answered comments. The menu of a comment no longer has "Original context" and "Link the version that answers this", and the text box no longer has the code and preview buttons: text between backticks still shows as code. The command line and the API still have these filters, and they and agents can still link versions.
- **The guides for agents use the current command names.** They still taught `reslope visibility`, `description`, `official` and `ls`; now they say `access`, `set --description`, `versions official` and `outline`. The old names still work. ([renamed commands](cli/README.md#renamed-commands), [#22](https://github.com/puroman/reslope/issues/22))

### Fixed

- **An address of a private artifact answers like an unknown one in more places.** Comments, new versions, edits, rollbacks, tags, previews, ownership and connector keys now give the same 404 to people who cannot open the artifact. People who can open it but not change it still get 403. ([API](docs/API.md#artifacts), [#478](https://github.com/puroman/reslope/issues/478))
- **Only people who could open an artifact learn that it was taken down.** Everybody else now gets the answer for an unknown artifact. Before, anyone with the address could tell. Someone who had only a share link gets that answer too.
- **Finishing an upload with another workspace than it was started for is refused with a clear message.** Before, the workspace named at the end was ignored, and the artifact was published in the first one. ([API](docs/API.md#uploads), [#468](https://github.com/puroman/reslope/issues/468))
- **Publishing or copying into a workspace with the operator token, or without signing in, is refused with a clear message.** Before, only folder and package uploads were refused. Everything else answered with success and put the artifact in no workspace. ([RBAC](docs/RBAC.md#http-api), [#373](https://github.com/puroman/reslope/issues/373))
- **An artifact that a signed-in person opened shows shared data only to that person.** If somebody else signs in to the browser meanwhile, the open page gets no data as that person and ends its own. Before, it could go on as somebody else until it was loaded again. If the same person was signed out and signs in again before the page next asks, usually within 25 seconds, the page keeps its data. ([#517](https://github.com/puroman/reslope/issues/517))
- **`Reslope-Account` works behind a proxy that asks for a password.** The server refused a request with this header and a session cookie if the browser also sent that password. Only a token next to a session cookie is refused now.
- **An artifact opened without signing in does not go on as somebody who signs in later.** If a person signs in to the browser in another tab, the open page gets no shared data as that person and cannot write as them. Before, it could until it was loaded again. ([#525](https://github.com/puroman/reslope/issues/525))
- For apps: `Reslope-Account: visitor` asks as a visitor. The server refuses the request if somebody is signed in.
- **An open artifact with shared data notices by itself that its reader's session has ended.** The page loads again as soon as a request for the data is refused for that reason. It then shows what may be seen without that session, or asks to sign in if nothing may. Before, the data stood still until somebody clicked into the window. ([#524](https://github.com/puroman/reslope/issues/524))
- **A list of notifications no longer shows a text that was edited just after your access ended.** Before, a request that was already running could still show it once. ([#216](https://github.com/puroman/reslope/issues/216))
- **The command line keeps the token of a separate link to itself.** With `--share-token` or `RESLOPE_SHARE_TOKEN`, content that contains the token is printed with `[redacted]` in its place, as it already was with the address of the link. A redirect to another artifact no longer takes the token along. ([#350](https://github.com/puroman/reslope/issues/350))
- **A change is not sent twice through an unusual proxy.** Once the server has shown that it is 0.3 or newer, a “not found” from a proxy no longer makes the command try the address of older servers. An answer that says `ok: false` or leaves out the new title no longer counts as done. ([#317](https://github.com/puroman/reslope/issues/317))
- **Sharing a folder with an empty ID is refused with 400.** Before, `POST /api/v1/me/sharing/scopes` took it for the whole library. If that was already shared, a confirmed request could change who sees it or stop the sharing; otherwise it answered 500. The apps and the command line do not send an empty ID. ([#506](https://github.com/puroman/reslope/issues/506))
- **Inviting somebody to a revoked share link is refused.** `POST /api/v1/artifacts/<slug>/shares/<shareId>/grants` answers 409 with `share_revoked`. Before, it answered 200, although the invitation opened nothing. The same goes for administrators. The apps and the command line do not use this address. ([#507](https://github.com/puroman/reslope/issues/507))
- **A request for a share link that is not valid JSON is refused, and creates no link.** Before, the server ignored such a body and created a link with the default terms, without the passcode or end date that was asked for. Starting an upload has the same check. A request without a body works as before. ([API](docs/API.md#public-addresses), [#496](https://github.com/puroman/reslope/issues/496))
- **The log also shows when an administrator of the server downloads or copies an artifact in the browser that only this role lets them read.** Opening it was recorded, but taking its files was not. The artifact's owner sees the entry too. ([#544](https://github.com/puroman/reslope/issues/544))
- **A token that no longer works is always reported as such.** A revoked, ended or unknown personal or app token now gets `401` with a `code` that says why, where the server said "forbidden" or "not found" before. Requests without a token, and public artifacts, are answered as before. ([API](docs/API.md#public-addresses), [#497](https://github.com/puroman/reslope/issues/497))
- **A token whose account the server does not admit is no longer called unknown.** The API and the MCP address answer 401 with `token_not_admitted`, and the text says who is admitted. Before, the API said that the token may belong to a different deployment, and MCP called it invalid, expired or revoked. ([more](docs/API.md), [#501](https://github.com/puroman/reslope/issues/501), [#519](https://github.com/puroman/reslope/issues/519))
- **A page or folder is no longer published twice after a broken connection.** The browser now remembers for five hours an upload whose outcome it does not know, also after the page was closed. Before, only archives were remembered; on plain HTTP that is still so. ([#546](https://github.com/puroman/reslope/issues/546))
- **`reslope publish` no longer reports an earlier update as its own publication.** With an `--operation-key` that had already been used to update an artifact, on a machine without a record of it, the command could say "Published" and name that artifact, although it had sent nothing. It now stops with exit code 4 and asks for a new key. ([details](cli/README.md#resume-an-interrupted-write), [#274](https://github.com/puroman/reslope/issues/274))
- **`reslope update` no longer reports the result of another artifact.** With an `--operation-key` that had already been used for another artifact, on a machine without a record of it, the command could say "Updated" and name that other artifact, although it had sent nothing. It now stops with exit code 4 and asks for a new key. ([details](cli/README.md), [#274](https://github.com/puroman/reslope/issues/274))
- **Two rare cases in the command line.** `reslope admin artifacts access show` no longer says that nobody has a role when the artifact is taken down while it looks. Commands that write a new file with `--out`, such as `admin export`, no longer replace a file that another program writes under the same name in that moment. ([#411](https://github.com/puroman/reslope/issues/411), [#349](https://github.com/puroman/reslope/issues/349))
- **A lost answer no longer signs an app out.** If the connection breaks while an app renews its sign-in, the app can ask again. Signing out then also ends the connection on the server. Before, the person had to sign in again. ([details](docs/APP-SIGN-IN.md#keep-it-working))
- **The first write of an open artifact after its reader signed in again is no longer refused.** An artifact with shared data that shows no errors lost that write without a word. A write for another person is still refused. ([#516](https://github.com/puroman/reslope/issues/516))
- **Connectors and automatic sign-in work behind a proxy that asks for a password.** A browser sends that password along in the `Authorization` header, and the server took it for a token. It refused to run a connector from a page and to let an artifact's owner set one up, and it never offered automatic sign-in. ([#526](https://github.com/puroman/reslope/issues/526))
- **PDFs, Word files and slides open in older browsers again.** They showed "Preview failed to load" in browsers without the newest functions, such as Chrome 133.
- **Forward right after Back works in the desktop app.** Before, the app could stay on the page of Back, or show “Could not load this page”.
- **No letter is lost while a name is written after an @ in a comment.** If the comments changed at the same moment, for example because an answer arrived, the letter just typed could disappear and the list of people did not open. ([#196](https://github.com/puroman/reslope/issues/196))
- **A `/mcp` request with several messages gets through after the wait, or hears that it is too large.** Each try used up places although the request was refused, so it could be refused for ever. Now it takes the places of each kind at once or none. More than 20 messages or 240 file parts in one request (once and twelve times `RESLOPE_RATE_LIMIT_BURST`) are refused with 400 and the code `batch_too_large`. ([#533](https://github.com/puroman/reslope/issues/533))
- For apps: the shared sign-in checks two numbers that a server sends. A waiting time that is no useful number counts as a minute, and the end of a session is left out if it is no number. ([#153](https://github.com/puroman/reslope/issues/153))
- For apps: `start` of the shared sign-in takes the name of a new connection, so that it is saved under that name at once. ([#278](https://github.com/puroman/reslope/issues/278))
- The API description of `GET /api/v1/artifacts/<slug>/comments/overview` says what the server does: it counts the threads and places the 300 open ones with the latest activity. It said that it places every open thread. ([#156](https://github.com/puroman/reslope/issues/156))

## 0.3.9 (2026-12-25)

Server and workspace administrators now use new command-line tools to manage Reslope. The website keeps the tools readers and authors use.

### Breaking changes

- **Administration is in the command line, and its pages are gone from the website.** After `reslope login --allow admin`, `reslope admin` has accounts, artifacts, settings, the log and maintenance, and `reslope workspace` has workspaces, members and defaults; `reslope login --allow workspaces` is for the administrator of one workspace. Changing who can open somebody else's artifact with a reason moved from Share to `reslope admin artifacts access`; the administrator of a workspace uses it after `reslope login --allow artifacts`. A change of somebody's role in a workspace no longer asks for a reason; the log still names who changed whom, and the new role. The old addresses lead to [the guide](docs/CLI-ADMIN.md).

### Added

- **An administrator of a workspace can add members from the command line.** `reslope workspace members add` takes an address after `reslope login --allow workspaces`. Until now it needed an administrator of the server. ([details](cli/README.md#manage-workspaces-and-their-members))
- **`reslope admin artifacts access` also has `passcode`, `follow` and `stop`.** An administrator can replace the passcode of somebody else's artifact, let the artifact follow its folder or the sharing defaults again, and stop all sharing of it in one step. Each needs a reason, which the server records. ([details](cli/README.md#change-who-can-open-anybodys-artifact))
- **Find any artifact in a workspace you administer, and list the versions of any artifact on a server you administer, from the command line.** `reslope workspace artifacts` searches titles and slugs and works with `--allow workspaces`. `reslope admin artifacts versions` gives the IDs that `reslope admin artifacts export --version-id` takes, and needs a reason, which the server records. ([details](cli/README.md#download-anybodys-artifact))
- **Whether viewers may edit the artifacts of a workspace can follow the server again.** `reslope workspace defaults set WORKSPACE --viewers inherit` ends the setting of the workspace. ([details](cli/README.md#defaults-of-a-workspace))
- **The server's log shows what its administrators change in a workspace:** creating, renaming and disabling it, its members, roles and sharing defaults. Before, only the workspace's own record had them. What an administrator of the workspace changes stays in that record alone. ([API reference](docs/API.md#administer-a-server), [#225](https://github.com/puroman/reslope/issues/225))
- **Find any artifact in a workspace, as its administrator, and list the earlier versions of any artifact, as an administrator of the server.** Both are new addresses of the API, for the command line. The list of versions needs a reason, which the server records. The [API reference](docs/API.md#find-an-artifact-in-a-workspace) has both. ([#426](https://github.com/puroman/reslope/issues/426))
- **An app can tell which abilities of the reader an artifact declares before it opens it in a web view.** The answer of `GET /api/v1/artifacts/<slug>/preview-address` has a new field, `uses`, for example `["db", "downloads"]`. These do not work at that address, so the app can open such an artifact in the browser. ([API reference](docs/API.md#show-a-version-in-an-app))

### Changed

- **An app connected to an account needs `artifacts:write` to find people.** Before, `artifacts:read` was enough for `GET /api/v1/users/search` and `GET /api/v1/authorization/subjects`, although the approval page describes it only as finding and opening your own artifacts. Too many searches from one account are now refused for a while. Reslope's own apps and the command line need no new permission. ([#432](https://github.com/puroman/reslope/issues/432))
- On a phone, the buttons in the bar of the library and at the top of the comments no longer take presses meant for their neighbours. A tap on the handle of the comments opens them fully; the arrow that did the same is gone. Many sentences of the web app are shorter and say "artifact" where they still said "site".
- **On macOS, closing the window no longer quits the desktop app.** An upload or a sign-in goes on, and a click on Reslope in the Dock shows the window again. To quit, press Command-Q or choose Reslope > Quit Reslope. ([#378](https://github.com/puroman/reslope/issues/378))

### Fixed

- **Shared data of an artifact is saved even if someone else loses access at that moment.** Before, writes that arrived together could all fail with "Artifact data is unavailable". ([#192](https://github.com/puroman/reslope/issues/192))
- **Asking what administrators did to an artifact you cannot open gives the same "not found" as for one that does not exist.** The answer was "forbidden" before, which showed that the artifact exists.
- **Signing in from a share link comes back to the comment it points to.**
- **The page that approves a program always notices a change of account,** even when its first check failed.
- **A comment whose answer got lost is no longer posted twice** when you change its text before sending it again.
- **The library stays on the screen when another part of it cannot be loaded,** with one sentence and "Try again".
- **A server that sends more artifacts than a page holds** no longer slows the library down.
- **The reader says when the page of an artifact did not arrive,** with "Try again" beside it.
- **The page that approves an app shows your email address** below your name, so that two accounts with the same name can be told apart.

## 0.3.8 (2026-12-25)

Administrators can now manage Reslope from the command line, including viewing, downloading and sharing other people's artifacts. Reslope records the reason for each of these actions, and the pages for uploading and opening artifacts are simpler.

### Breaking changes

- **"Upload new version" no longer offers "Set as official version" and "Choose folder".** An official version stays the official one; `reslope versions official` changes it. For an artifact made from a folder, choose an archive, or use `reslope update` with the folder.

### Added

- **See and change who can open anybody's artifact from the command line, as an administrator.** `reslope admin artifacts access` shows and changes the main link, the roles and the independent links. Each command needs a reason, which the server records and the artifact's owner sees, also for a preview. The everyday `reslope access` stays as it was. ([details](cli/README.md#change-who-can-open-anybodys-artifact))
- **Download anybody's artifact from the command line, as an administrator.** `reslope admin artifacts export` needs a reason, which the server records and the artifact's owner sees. Approve `reslope login --allow admin` again to use it; the approval now includes it. `reslope export` stays as it was. ([details](cli/README.md#download-anybodys-artifact))
- **A guide for administering a server without a browser.** It goes from an empty server to daily work, with what an agent checks after each command and the few things that still need a person. ([details](docs/CLI-ADMIN.md))
- **Change who can open the artifacts in a workspace you administer, from the command line.** Approve `reslope login --allow artifacts`, and `reslope admin artifacts access` works for them, with a reason each time. `--allow workspaces` does not include it. ([details](cli/README.md#change-who-can-open-anybodys-artifact))
- **An administrator of a workspace can change who can open the artifacts in it with a token, as in the browser.** It takes the power `artifacts` and a reason, and each use is recorded. ([details](docs/API.md#administer-a-server))
- **Name a workspace by its slug wherever the command line took only its ID.** `--tenant`, `RESLOPE_TENANT`, `--workspace` of `reslope claim` and `reslope defaults`, and `reslope admin users set-workspace` take the slug or the ID. For a word that names none of your workspaces, no change is sent, and the answer names `reslope workspace list`. ([details](cli/README.md#name-the-workspace-of-a-call))
- **Back, Forward and "Open in browser" in the menu bar of the desktop app.** The menu bar can also close the window, opens the documentation and marks the server on the screen. F6 goes from the page to the strip at the top and back. ([details](apps/desktop/README.md))
- **The desktop app opens where you left it.** The window comes back in its place and size, and the strip and the app's own screens follow the theme that you choose in the interface. ([#211](https://github.com/puroman/reslope/issues/211))
- **Settings in the unreleased phone app has light or dark, help, and a way to report a problem.** The app follows your phone, or stays light or dark. ([details](docs/PHONE.md), [#35](https://github.com/puroman/reslope/issues/35))

### Changed

- **"Upload new version" works like "Upload".** It opens the file dialog at once, then asks one short question that names the next version and who will be able to open it. You can go on reading while the file is on its way, and then see the new version. An older version that you opened stays open and offers the new one. If someone else published meanwhile, you are asked again.
- **The pages before an artifact are much plainer.** Approving a program, "Access denied", "Page not found" and a link that no longer works each show a title, one or two sentences and one main button. The approval still says who the program acts as, what it may do and how to stop it.
- **Without signing in, a private artifact asks you to sign in.** With an account that has no access, the page names it and offers "Switch account".
- **Signing in from the Reslope app takes one short page.** It names the account, says that the app gets full access and warns you to allow only a sign-in you started yourself. "Switch account" is there too, and on a phone every button is on the first screen.
- **You can put any artifact you can open into your folders.** Before, "Move to folder" failed for one that you can open only because it is open to your workspace. Filing it gives nobody access. ([details](docs/API.md#show-a-persons-library), [#275](https://github.com/puroman/reslope/issues/275))
- **A shared folder looks like the library.** Its cards have pictures, and the name of the person who shared it stands once at the top. "Can comment" and the workspace on each card are gone.
- **Waiting, empty and failed look the same everywhere.** Lists, panels and dialogs show quiet placeholders of about the size of what comes, and only when the answer takes a moment. What could not be loaded says so in one sentence, with "Try again" beside it, and what was already on the screen stays.
- **An administrator can no longer give an artifact without an owner to a guest.** Claiming and transferring already refused guests.
- **Questions about roles answer "not found" for an artifact you cannot open and a workspace you do not administer.** Before, the answer differed from that for an ID that does not exist.

### Fixed

- **A refused or interrupted upload keeps your file.** The message offers "Try again", so you do not have to choose the file again. ([#300](https://github.com/puroman/reslope/issues/300))
- **"Upload new version" refuses a file of the wrong kind at once.** If you choose an archive for a PDF, for example, it says which files fit, before anything is sent. ([#86](https://github.com/puroman/reslope/issues/86))
- **A folder or pin is no longer saved when the sign-in or token ends during the request.** The answer is now 401, as for other changes. ([#242](https://github.com/puroman/reslope/issues/242))
- **"Switch account" on "Access denied" no longer signs you out in the desktop app.** It leads to your other accounts, like the account menu. ([#339](https://github.com/puroman/reslope/issues/339))
- **"Try again" in the desktop app keeps your page.** If the server was down or busy for a moment, an open dialog or a half-written form is still there afterwards. The app also says when the server still can't be reached. ([#301](https://github.com/puroman/reslope/issues/301), [#116](https://github.com/puroman/reslope/issues/116))
- **The desktop app says what it waits for and what went wrong.** A new sign-in shows at once that an earlier one is still ending. There are messages for a server that answers with an error, a list of servers that cannot be saved, and one that was damaged. ([#124](https://github.com/puroman/reslope/issues/124))
- **On Linux the strip of the desktop app moves the window.** The menu item "Zoom", which did nothing there, is gone, and zooming with Settings open no longer changes the page behind it. ([#117](https://github.com/puroman/reslope/issues/117), [#118](https://github.com/puroman/reslope/issues/118))
- **A button that works keeps its width and its label's place.** "Delete folder", "Allow" and others no longer change size while the server answers.

## 0.3.7 (2026-12-25)

Visitors who open an artifact without signing in see the name the author signs in with, or no name.

### Changed

- **The people behind an artifact show to members of its workspace.** The row of faces in the reader and on the cards is for them. Everybody else sees the author under the name from their sign-in, or no name. Comments, mentions, notifications, likes and versions name people by the same rule. A name is never an email address.

## 0.3.6 (2026-12-25)

The library now has six places and a choice of cards or a list, Settings fits on one page, and signing in takes one button. Filters, bulk changes and folder sharing move to the command line, where you can also manage comments, tokens, shared data, versions and access, and administer the server under your own name.

### Breaking changes

- **Changing several artifacts at once in the library is gone.** In a terminal, `reslope access set`, `reslope set --folder` and `reslope delete` take several artifacts.
- **The card menu no longer has "Artifact status", "Upload new version", "Save a copy" and "Download".** Use `reslope lifecycle set`, `reslope update`, `reslope fork` and `reslope export`. The reader's menu still uploads and downloads, and "Copy link" is in Share. Without an account the menu keeps "Copy link" and "Download", and an installation without accounts also keeps "Save a copy".
- **Choosing the official version and marking a draft are gone from the library and from new uploads.** Use `--official` or `--draft` when you publish, and `reslope versions official` or `reslope lifecycle set` later. "Upload new version" in the reader still offers the official version.
- **The filters for format, sharing, drafts and retired artifacts are gone from the library.** Their old addresses still work, and the title then says that the list is filtered. Your own drafts and retired artifacts always show in All and Yours. In a terminal, `reslope find` has all these filters.
- **Sharing a folder or your whole library is gone from the browser.** Use `reslope folders share`, `unshare` and `sharing`, with a folder ID or `all`. Shared folders and their links keep working, and the library still renames and deletes folders. ([details](cli/README.md#share-a-folder-or-the-whole-library))
- **"Copying data" is gone from the reader's menu.** The owner decides with `reslope set SLUG --data-copy off` or `on` whether the shared data can be copied; `off` counts for the owner too. What you chose before stays.
- **The theme button beside the title is gone.** The theme is in Settings. Without signing in, you see the theme of your system, or the one you chose before.
- **The list of running and finished uploads is gone.** The progress shows where you upload, and a finished upload is in your library. Settings lists only those that failed. In a terminal, use `reslope uploads list`.
- **The agent guide no longer has tabs for each client and a form for tokens.** Create a token in Settings. The configuration for each client is in the [MCP guide](docs/MCP.md) and the [command line guide](cli/README.md).
- **Two addresses that served only the removed browser editor are gone.** `GET /api/v1/artifacts/<slug>/editor` and `GET /api/v1/artifacts/<slug>/edit-frame` answer 404. `POST /api/v1/artifacts/<slug>/edit` stays. ([#203](https://github.com/puroman/reslope/issues/203))

### Added

- **Use several accounts on one server in the desktop app.** Settings lists each server with its accounts. There you add an account, sign out of one, or remove one, and the others stay signed in. ([details](apps/desktop/README.md))
- **The desktop app shows what is new in your other accounts.** A dot at the top says that something is unread there, and a triangle that an account needs you to sign in. The menu says how many mentions and replies wait for each account. ([details](apps/desktop/README.md))
- **Organize your library from the command line.** `reslope folders` creates, renames and deletes folders, and saves them to a file and brings them back. `reslope pins` lists, adds and removes pins. `reslope set` files several artifacts at once, and `reslope delete` deletes several after a question. ([details](cli/README.md#find-and-file-work))
- **Share a folder or your whole library from the command line.** `reslope folders share` shows first which artifacts change and which open to more people, then gives you the link; `folders unshare` stops it. `reslope set --folder` can now also move artifacts into and out of a shared folder. ([details](cli/README.md#share-a-folder-or-the-whole-library))
- **Administer from the command line under your own name.** After `reslope login --allow admin` and your approval in the browser, `reslope admin` and `reslope workspace` work for 30 days. `--allow workspaces` is for the workspaces you administer. The operator token still works too. `reslope logout` now also ends the sign-in on the server, and says so if it could not. ([details](cli/README.md#administer-under-your-own-name))
- **The API lets a server administrator download any artifact and change who can open it, for a recorded reason.** A personal token can do it with the new scope `artifacts`, which a person approves in the browser for 30 days. Tokens you approved before do not have it. The artifact's owner sees what was done and the reason. ([details](docs/API.md#administer-a-server), [#353](https://github.com/puroman/reslope/issues/353))
- **The unreleased phone app signs you in and lists your artifacts.** After you enter your server's address, you approve the app in the phone's browser. The library shows your artifacts with their pictures, the pinned ones on top and your folders beside them, and opens them in the browser. Search finds an artifact while you type and offers what you opened last. In an artifact's menu you pin it or share its link. Settings has a layout with two columns. You can add several servers and accounts, switch between them in the menu at the top, and sign out on the account's page. ([details](apps/mobile/README.md#the-library), [#35](https://github.com/puroman/reslope/issues/35))
- **`reslope uploads list` also shows uploads that are still open.** You see what has arrived and until when the server keeps it. After you cancel a failed upload, the command no longer asks for a new key, because the same one works again. This needs a server from 0.3.5 on. ([details](cli/README.md#look-after-an-upload), [#264](https://github.com/puroman/reslope/issues/264))
- **Change who can open several artifacts at once, and what new ones start with, from the command line.** `reslope access set` shows first how each artifact changes, then changes all of them or none; `access show` says where the access of each comes from. `reslope defaults` shows, sets and clears the access of your new artifacts; existing ones keep theirs. ([details](cli/README.md#change-several-artifacts-at-once))
- **Find what the website's library finds from the command line.** `reslope find` filters by folder, kind, pins, access and what others share with you, and sorts by title. In a search, `--current` leaves out retired and replaced work and drafts of other people; your own drafts stay, marked as such. `find --collection` opens a shared folder or library by its link, also without signing in. ([details](cli/README.md#filter-your-library))
- **See and end what can act for you, from the command line.** `reslope tokens` lists your personal tokens, ends them, and makes one for another program after you approve it in the browser. `reslope apps` lists and disconnects connected apps, `reslope connectors disconnect` removes the key of a Live connector, and `reslope notifications` shows your notifications and marks them as read. ([details](cli/README.md#your-tokens-apps-and-notifications))
- **Publish and file in one command.** `reslope publish` takes `--tag`, a feed card and `--folder`. Everything is checked before anything is published, and a shared folder is refused, because filing there changes who can open the artifact. ([details](cli/README.md#publish-and-file-in-one-command))
- **Copy an artifact with its shared data, and hand one over, from the command line.** `reslope fork` takes `--with-data` and `--version-id`, and `--check` shows first what can be copied. `reslope set --data-copy off` stops others from copying the data, `reslope export --with-data` saves it with the files, and `reslope transfer SLUG --to EMAIL` gives an artifact a new owner. ([details](cli/README.md#copy-an-artifact-with-its-data))
- **Comment on an exact place from the command line.** `reslope comments add` can name a passage, a point in a picture or a page of a PDF. `add` and `reply` can also send pictures and mention people. `comments image` saves a picture from a comment, and `comments result` links the version that answers a thread. ([details](cli/README.md#comment-on-an-exact-place-with-pictures-and-mentions))
- **Find, count and hand over comments from the command line.** `reslope comments list` now filters by text, author, mention, answer and unread. `comments summary` counts, `comments handoff` writes the open comments as one request for an agent, and `mark-read`, `follow` and `unfollow` do what the website does. `reslope like` and `reslope activity` are new too. ([details](cli/README.md#find-count-and-hand-over-comments))
- **Write, answer and close comments from the command line.** `reslope comments` can now `add`, `reply`, `edit`, `delete`, `resolve`, `reopen` and `react`. A lost connection never writes a comment twice, and `delete` shows the message and asks first. ([details](cli/README.md#write-answer-and-close-comments))
- **Look after the main link of an artifact from the command line.** `reslope access set --audience passcode` protects it with a passcode, and `access passcode` reads or replaces that. `access follow` goes back to the sharing of the folder, library or defaults, `access stop` ends all sharing, and `access explain` says what you may do and why. ([details](cli/README.md#the-main-link-of-one-artifact))
- **Compare versions, wait for the next one and save files from the command line.** `reslope versions diff` shows what changed, `versions wait` ends when there is a new version, and `versions list` names who made each. `reslope export --original` gives back the uploaded file, `preview --save` the picture, and `reslope open` opens the artifact in the browser. `edit --from-version` builds on an earlier version, and public artifacts can be exported without signing in. ([details](cli/README.md#compare-versions-and-save-files))
- **See and change who has a role on an artifact from the command line.** `reslope access people` lists them, and `access grant` and `access revoke` show first what a role newly allows or what still lets somebody in. `access roles`, `access managed`, `people search` and `audit` help with that. ([details](cli/README.md#people-and-their-roles))
- **Change shared data without replacing whole documents, from the command line.** `reslope data` can now `update` fields, `delete` documents, write a `batch` as one, reserve a document with `acquire`, and name the people behind the data with `profiles`. Nothing overwrites what somebody else changed meanwhile. `data ls` says when the data last changed, and `reslope connectors show` shows what a Live connector declares before its owner approves it. ([details](cli/README.md#change-shared-data))
- **Set the defaults of a workspace, name exactly one account, and check the server, from the command line.** `reslope workspace defaults` shows and sets who can open new artifacts, whether readers may comment and whether viewers may edit. `reslope workspace members add` and `reslope admin artifacts set-owner` take a user ID when several accounts have the same address. `reslope server info --check` says without signing in whether the server is up and ready. ([details](cli/README.md#defaults-of-a-workspace))
- **Open a link from the command line, also with a passcode.** `reslope info ADDRESS` says what a main or separate link opens, which version, and what it allows. If it does not open, it says whether a sign-in, another account or a passcode is missing. Commands that only read one artifact take an address too, and `--passcode-file` reads through a passcode. ([details](cli/README.md#open-a-link-or-read-with-a-passcode))
- **Set up an agent from the command line.** `reslope setup agent` shows what your server has for Claude Code, Codex, `AGENTS.md` and Cursor, and what is there already; with `--write` it writes it and never replaces what you changed by hand. `reslope setup mcp` prints what connects a client, and `reslope help --json` lists every command for agents. ([details](cli/README.md#set-up-an-agent))
- **Publish without an account from the command line, and claim it later.** With `--anonymous`, `reslope publish`, `find`, `edit` and other commands work without an account, also if you are signed in. After signing in, `reslope claim` puts the artifacts into your account. ([details](cli/README.md#publish-without-an-account))

### Changed

- **The desktop app says which account you are using.** The account stands next to the server's name at the top, and "Sign in" is always for that one. ([details](apps/desktop/README.md))
- **Clearer sign-in screens in the desktop app.** They say when the app finishes your sign-in, how long a busy server wants you to wait, and that nothing was added after you declined. ([details](apps/desktop/README.md#how-signing-in-works), [#282](https://github.com/puroman/reslope/issues/282))
- **The library is much simpler.** The sidebar has search, six places, your folders and one closed group of tags. A card shows its picture, title, who can open it, whose it is and when it changed. Its "…" menu has Share, Pin, Move to folder and Delete. Everything else about an artifact is in the reader or a command away. Old addresses with filters still open.
- **The list is a real choice now, also on a phone.** It replaces the table and the feed. Display has Grid, List, Recently updated and Title A–Z.
- **The desktop app shows the server's name once.** The strip at the top has the sidebar button now, so the row with the logo and the second button are gone from the page. ([details](apps/desktop/README.md))
- **"Switch account" in the desktop app signs nobody out.** It lets you pick another account of the server, or add one, and the page you were on stays as it was. ([#259](https://github.com/puroman/reslope/issues/259))
- **The desktop app says which side is too old.** If a server is older than 0.3.1 or needs a newer app, you see that and what to do, also for a server that is already in your list. ([details](apps/desktop/README.md))
- **With an account, you see who will be able to open an upload before you send it.** One sentence follows your own sharing default, or that of your shared library.
- **On a server with accounts, the sidebar shows only Public until you sign in.** It no longer leads to a sign-in page.
- **Settings is one page.** It has the theme, who can open what you publish, and the apps and tokens that act as you. Uploads that failed and artifacts made in this browser show there only when there are some. A change to who can open new artifacts is saved at once. While you share your whole library, that decides, and Settings says so. For a token with extra powers it shows what the token may do and when it ends. Old addresses open the right part of the page.
- **The list of connected apps says whether the Reslope app is on a computer or a phone.** That makes it easier to end the sign-in of a lost phone. Apps that are connected already get the new name when you sign in again. ([#304](https://github.com/puroman/reslope/issues/304))
- **The menu under your picture is short.** It has Settings, Switch account and Sign out, and Administration for administrators. On a server without accounts, Settings is in the sidebar.
- **Connecting an agent takes one page.** Copy the prompt or the server address. The full guide has the rest, with the commands that install the skill at its end.
- **Signing in is one button.** The page before it has only that, the guest sign-in if your server allows it, and the way to connect an agent.

### Fixed

- **What you end in the desktop app stays ended.** After you sign out, remove a server or cancel a sign-in, the app finishes the job at its next start if it was closed or crashed before the end. ([#245](https://github.com/puroman/reslope/issues/245), [#246](https://github.com/puroman/reslope/issues/246))
- **The desktop app keeps your work when a session ends.** It opens a new session without loading the page again, so an open dialog, a chosen file or an unfinished comment stays. ([#279](https://github.com/puroman/reslope/issues/279))
- **"Remove" in the desktop app always removes the server on the screen.** If two signed-out servers had the same name and you used the same email on both, it could remove the other one.
- **The desktop app no longer gets stuck on "Loading…"** when it is started on a busy computer.
- **A strange name of a person can no longer disturb the desktop app.** Line breaks, control characters and characters that turn the text around are taken out, and a very long name is cut. ([#313](https://github.com/puroman/reslope/issues/313))
- **Choosing a server twice in quick succession in the desktop app no longer shows an error.** The app opened its page twice. ([#343](https://github.com/puroman/reslope/issues/343))
- **The shortcuts in the library have the names of your own keyboard.** Outside macOS it says Ctrl K instead of ⌘K.
- **A long title or server name no longer breaks the top of the library.** On a phone, "Public" was cut to "P…", and a server name could turn the text around it to the other direction.
- **Recent no longer offers "Pin" for an artifact that is pinned.** Where it does not know, the menu leaves the action out; Pinned and the reader have it. ([#268](https://github.com/puroman/reslope/issues/268))
- **Versions keeps a running restore and its error when you turn the phone.** Before, the list started anew and a failure did not show. ([#205](https://github.com/puroman/reslope/issues/205))
- **A very long server name no longer runs under the buttons of Administration.** It ends in "…". ([#212](https://github.com/puroman/reslope/issues/212))
- **Share says when the link lets someone edit who is listed with less.** One sentence names them, and only in that case. ([#235](https://github.com/puroman/reslope/issues/235))
- **A long folder name is no longer cut through an emoji.** The name then ended in a broken character. ([#340](https://github.com/puroman/reslope/issues/340))
- **Back in the browser returns to the place before in the library.** Before, a place, folder or tag from the sidebar replaced the one you came from.
- **An error page no longer shows instructions meant for agents.** Agents still find them in the page source and in the answer of the server. ([#212](https://github.com/puroman/reslope/issues/212))
- **Settings shows no value that it could not load.** It says so and offers to try again. Before, it could show the text of the server's error.
- **A refused publication key now says what to do.** If the key of `reslope publish` or `update` belongs to other files or options, or to a cancelled upload, the command says that this attempt published nothing, how to see what the key published, and to choose a new `--operation-key`.
- **Publishing several files again with the same key works after the first try stopped and its upload expired.** Before, the server kept answering 404 for up to seven days. ([#273](https://github.com/puroman/reslope/issues/273))
- **A key is free again once a failed folder or archive has expired.** Before, publishing the same files with the same key was refused for up to seven days. ([#294](https://github.com/puroman/reslope/issues/294))
- **Apps can rely on the library's addresses.** `GET /api/v1/feed` and the addresses for pins are public now, so an app on a phone keeps working with older and newer servers. The docs name the fields an app may read, and a test holds them. ([#309](https://github.com/puroman/reslope/issues/309), [details](docs/API.md#show-a-persons-library))

## 0.3.5 (2026-12-25)

Share now fits in one dialog, and commands replace the browser editor, the publishing bookmark, Explore and the notifications page. You can administer a server from the command line and approve extra permissions for a personal token in your browser.

### Breaking changes

- **The browser editor is gone.** Change one file with `reslope edit`, or a whole artifact with `reslope pull` and `reslope push`. An old `/edit` address opens the artifact.
- **The "Publish this page" bookmark is gone.** Use `reslope publish`, or Upload in the library. A bookmark you still have opens the library and publishes nothing.
- **Explore is now the library's Public view.** It needs no account, and `/explore` leads there. In a terminal, use `reslope find --public`.
- **The notification center page is gone.** The bell keeps the same list and now also shows on a phone. In a terminal, `reslope comments list <slug>` shows the comments of an artifact. `/notifications` opens the library.
- **Some sharing controls moved to the command line.** Use these commands instead.
  - Manage separate links with `reslope access links list`, `create`, `update` and `revoke`. Share still says how many there are.
  - Choose who may comment with `reslope comments policy`. Share still says "Comments are off".
  - See who opened an artifact with `reslope views`. “Who opened it” also left the reader’s menu.
  - List an artifact publicly with `reslope access <slug> public`. Share still says when it is listed.

### Added

- **Approve extra permissions for a personal token.** A program can ask to manage your sign-ins, workspaces you administer or the server. You approve the request in your browser. Your role still limits every request, the token expires after 30 days and the log names both you and the token. Existing tokens gain no permissions. ([details](docs/API.md#give-a-token-extra-powers), [#174](https://github.com/puroman/reslope/issues/174))
- **Sign in to the desktop app through your usual browser.** Once you approve the app, it opens the server as you and keeps you signed in across restarts. It encrypts tokens using the system keychain. ([details](apps/desktop/README.md#how-signing-in-works), [#35](https://github.com/puroman/reslope/issues/35))
- **Personal tokens can revoke themselves, cancel uploads and read notifications through the API.** Previously you needed a browser or an agent. App tokens can also cancel uploads and read notifications, and can mark notifications as read with write permission. ([details](docs/API.md#public-addresses), [#174](https://github.com/puroman/reslope/issues/174))
- **Apps can check that a sharing change still matches what you approved.** If the main link changed in the meantime, the server rejects the change so nobody else gets unintended viewing or editing access. ([details](docs/RBAC.md))
- **Administrator scripts can identify an account by ID and email together** when adding a member or assigning an owner to an unowned artifact. The server rejects mismatches. Previously a reassigned address or one verified by several accounts could select the wrong person. ([details](docs/API.md#what-a-server-can-do), [#240](https://github.com/puroman/reslope/issues/240))
- **Scripts can rely on documented fields in the public administration API.** It now covers server status, logs, accounts and taking down, deleting and recovering artifacts. ([details](docs/API.md#administer-a-server), [#204](https://github.com/puroman/reslope/issues/204))
- **Manage any artifact with `reslope admin artifacts`.** With the operator token you can find, take down, delete or restore an artifact and assign an owner to one that has none. ([details](cli/README.md#administer-a-server))
- **Change server settings and run maintenance from the command line.** `reslope admin config` shows and changes live settings and explains each change before you confirm. Use `reslope admin tag-groups` to manage tag groups, `reslope admin preview-key` to replace the preview key and `reslope admin maintenance` to run cleanup or indexing immediately. These commands require the operator token. ([details](cli/README.md#settings-of-the-server))
- **Manage workspaces and members from the command line.** Anyone can list their own workspaces with `reslope workspace`. With the operator token you can also create, rename, disable and enable workspaces. Use `reslope workspace members` with that token to add or remove people, change roles and see what blocks a removal. ([details](cli/README.md#manage-workspaces-and-their-members))
- **Keep server configuration in a YAML file.** With the operator token, `reslope admin export` writes settings, tag groups, workspaces and members, `reslope admin diff` compares the file with the server and `reslope admin apply` applies the file. Only `--prune` removes members and tag groups you deleted from the file. ([details](cli/README.md#the-configuration-as-a-file))
- **Inspect failed uploads and retry without resending files.** Use `reslope uploads` to list submitted folders and archives, see why an upload failed, retry it or cancel it. `reslope uploads operation` finds a publication by key and `reslope uploads handoff` lets a machine without your credentials send an archive. `reslope whoami` now shows upload and data limits. ([details](cli/README.md#look-after-an-upload))

### Changed

- **Share is one short dialog.** Add people, assign each a role, and choose who can open the link and whether they can view or edit. Before the link opens to more or fewer people, the dialog says what changes, and "Stop all sharing" names everyone who loses it. If access details are unavailable, the dialog shows no access level.
- **The same names for access everywhere.** "Members of this workspace", "Signed-in users" and "Anyone with the link" now appear in both the interface and API labels.

### Fixed

- **Share refreshes access details if someone changes them while you confirm.** It leaves access untouched, including when you change editing by link or choose “Restore default sharing”. ([#237](https://github.com/puroman/reslope/issues/237))
- **The desktop app contacts only your servers.** On Linux and Windows it no longer checks Google for dictionaries at startup. Spell checking is temporarily unavailable on both platforms. ([#208](https://github.com/puroman/reslope/issues/208))
- **The desktop app shows “Loading…” instead of a blank page while a slow server responds.** ([#209](https://github.com/puroman/reslope/issues/209))
- **Using Back and Forward in quick succession in the desktop app no longer leaves a blank page or an error.** ([#210](https://github.com/puroman/reslope/issues/210))
- **The desktop app rejects a mistyped `https//` as an invalid address.** It used to send a request to a server named “https”. ([#282](https://github.com/puroman/reslope/issues/282))
- **The reader shows “Connections” only for artifacts with a connector.** Previously it appeared on every artifact you owned. ([#226](https://github.com/puroman/reslope/issues/226))
- **Repacking a folder for a shell upload no longer restores deleted files.** The ZIP command given to agents used to append to an existing archive of the same name. If you saved the old command, delete the archive before packing. ([#247](https://github.com/puroman/reslope/issues/247))
- **The administrator log now records default workspace changes.** It shows who made the change, whose default changed and the old and new workspaces. Previously only the workspace’s own record showed this. ([#207](https://github.com/puroman/reslope/issues/207))
- **You can repeat `reslope publish` and `reslope update` with `--visibility` after an upload expires or is cancelled.** Previously every retry returned 404. The command resends files if the key has no publication, returns the artifact with its current access if it was published and stops if the outcome is unknown. The same key and settings also find the artifact from another machine. ([#265](https://github.com/puroman/reslope/issues/265))
- **Cancelling a failed upload frees its key immediately.** You can publish the same files again with that key without waiting for the upload to expire. ([#244](https://github.com/puroman/reslope/issues/244))

### Upgrade steps

Back up your database before upgrading. The API runs `0005-token-scopes` and `0006-token-log` automatically at startup. Both add only nullable columns. No new settings are required. If you return to 0.3.4, you can keep the upgraded database. Tokens with extra permissions work as ordinary personal tokens on 0.3.4.

## 0.3.4 (2026-12-25)

The artifact fills the window, with one small row of controls and a short menu. The command line now handles more of the work, with consistent output, errors and exit codes for scripts and agents.

### Breaking changes

- **Link addresses stay out of logs.** `reslope info --shares --json` no longer includes the secret `url` that lets someone open a link. To read addresses in a script, use `reslope access links list <slug> --show-urls --json`. ([details](cli/README.md#independent-links))
- **Each exit code now means the same thing across commands.** With `--json`, standard output contains one JSON value or nothing. Errors go to standard error as one line of JSON. Check scripts that rely on the previous behavior. ([details](cli/README.md#exit-codes), [#179](https://github.com/puroman/reslope/issues/179))
  - `grep` and `set` exit with 1 for a missing artifact. Commands that need your own library, including `find` and `folders list`, exit with 1 for an operator token.
  - A token the server rejects always gives 3, including for `whoami`.
  - `data import` exits with 5 if it stops partway through. So does `update --title --description` if only the title was saved.
  - `skill --json` and `--help --json` now print JSON.

### Added

- **Type `rslp` for short.** It has the same commands, connections and output as `reslope`. ([details](cli/README.md#from-checkout-to-first-report))
- **Choose who can comment and see who opened an artifact.** `reslope comments policy` turns comments off or limits them to signed-in people or members. `reslope views` shows opens over the last seven days, followed by who opened the artifact and when. ([details](cli/README.md#choose-who-may-comment))
- **Change a separate link without changing its address.** `reslope access links update` changes its name, audience, permissions, expiry, version, passcode and list of people. `reslope access links list` shows the links. `reslope access links create --to` invites people when you create one. ([details](cli/README.md#independent-links))
- **Check a server and manage its accounts.** With an operator token, `reslope admin status` and `reslope admin log` show counts, warnings and administrator activity. Use `reslope admin users` to find, disable or enable accounts and set their default workspace. ([details](cli/README.md#administer-a-server))
- **Apps can specify the account for a request.** With the `Reslope-Account` header, the server refuses a request if the session has ended or belongs to someone else. This prevents publishing anonymously or under the wrong account. ([details](docs/API.md#say-which-account-a-request-is-for), [#178](https://github.com/puroman/reslope/issues/178))
- **The unreleased phone app checks your server address.** It tells you whether it can use the server. Sign-in is still unavailable. ([details](apps/mobile/README.md))

### Changed

- **One movable button opens the reader controls.** Press it for Back, Like, Comments, Share and the “…” menu. The artifact stays in place. The button shows a label only for a draft, a retired artifact or an older version.
- **The “…” menu shows who can open the artifact and when its data last changed.** It lists Versions, Pin, Download, Rename and Delete according to your permissions.
- **Versions appear in a single list.** Press a version to open it. From an older version, return to the current one or choose “Restore version 2”, for example, to add a new version and keep all the others.
- **“View history” is now “Who opened it”** in the reader and in Share. Before you delete an artifact, one sentence explains what will happen.
- **Several tasks have moved out of the reader.**
  - Use `reslope versions official` and `reslope lifecycle set` to mark versions as official, draft, retired or replaced. The marks remain visible.
  - Use `reslope data` in place of the data panel, `reslope set` to edit descriptions and tags, and `reslope fork` to save a copy.
  - Open the browser editor with `reslope edit`, or work locally with `reslope pull` and `reslope push`.
  - The reader no longer compares two versions. A comment still shows the artifact before and after its fix.
  - Use your browser for phone and tablet sizes and full screen. Presentation view, “Hide controls”, the library list and administrator activity have also left the reader. Old addresses with `presentation=1` or `panel=data` open the reader.
- **The unreleased desktop app ships with its own screens.** It asks the server only for data and previews. ([details](apps/desktop/README.md#where-the-interface-comes-from), [#162](https://github.com/puroman/reslope/pull/162))

### Fixed

- **A missing option value now stops every command with exit code 2.** Previously, `reslope update SLUG report.pdf --title --official` used `--official` as the title and left the version unofficial. To use that literal title, write `--title=--official`. ([details](cli/README.md#exit-codes))
- **`reslope push` keeps the description when you pass `--visibility`.** It previously dropped the description without warning. ([#180](https://github.com/puroman/reslope/issues/180))
- **Share keeps both entries for someone invited by email and by account.** Saving the people on a link used to remove the account entry, which could cost someone access if their email changed. ([#202](https://github.com/puroman/reslope/issues/202))

## 0.3.3 (2026-12-24)

The Share dialog now shows who can open a link and keeps the access you chose. This release also adds server support and components for the desktop and phone apps still in development.

### Added

- **Apps can check what a server supports.** `GET /api/v1/instance` reports the server’s `release` and lists its `features` so apps can check support before offering a feature. ([details](docs/API.md#what-a-server-can-do), [#35](https://github.com/puroman/reslope/issues/35))
- **The server supports phone sign-in.** A phone app can sign you in through the system browser sheet. ([details](docs/APP-SIGN-IN.md#on-a-phone), [#35](https://github.com/puroman/reslope/issues/35))
- **Apps can show an artifact in a web view without cookies.** `GET /api/v1/artifacts/<slug>/preview-address` returns an address for one version, valid for up to 30 minutes. Apps can request a new address before the old one expires. ([details](docs/API.md#show-a-version-in-an-app), [#35](https://github.com/puroman/reslope/issues/35))
- **The desktop interface can run from local files.** `bun run --cwd apps/web build:desktop` builds an interface that requests only data and previews from the server. The desktop app does not display it yet. ([details](apps/web/README.md#interface-of-the-desktop-app), [#152](https://github.com/puroman/reslope/pull/152))
- **The desktop interface supports the editor, “Publish this page” and passcodes.** Approvals for other apps and devices open in your browser. ([details](apps/web/README.md#interface-of-the-desktop-app), [#165](https://github.com/puroman/reslope/pull/165))

### Fixed

- **Share preserves existing access when you press Enter in the people search.** “Try again” repeats the last failed change. New links keep the settings you submitted, and Share no longer guesses who can open a link. ([#157](https://github.com/puroman/reslope/issues/157))
- **The desktop app asks before using HTTP for local addresses.** For names like `r7k2.localhost:4777`, which local mode recommends, it asks to use HTTP instead of trying HTTPS. It always rejects other schemes such as `ftp:/team.example.test`. ([#136](https://github.com/puroman/reslope/issues/136))
- **The desktop app reports and reloads a page that stops working.** A page can no longer block a reload, its own removal or quitting the app. Slow pages show “Loading…” instead of a blank window, and keyboard focus stays in place. ([#138](https://github.com/puroman/reslope/pull/138))

## 0.3.2 (2026-12-24)

The bar and every panel now lie over the artifact and no longer move it.

### Added

- **The server can run for one person on their own computer.** Local mode needs no sign-in provider and answers only on that computer. This is the server part of the desktop app. ([details](docs/LOCAL-MODE.md), [#35](https://github.com/puroman/reslope/issues/35))
- **Use several servers and accounts from the command line.** `reslope login` adds a connection, `reslope accounts` lists, switches and removes them, and `--account` uses another one for a single call or MCP relay. Your current sign-in carries over. ([details](cli/README.md#several-servers-and-accounts), [#35](https://github.com/puroman/reslope/issues/35))

### Changed

- **The artifact stays still.** The comment panel, the data panel, the sheet on a phone and the notice of an old or retired version now lie over the artifact, like the bar. Before, they made it narrower or shorter, or moved it.

### Fixed

- **A pin on a wide table stays with its table.** In an area that scrolls sideways, the pin could stand in another part of the page.

## 0.3.1 (2026-12-24)

Comments got a full check of every button, gesture and state. A linked folder can now be updated in place.

### Added

- **See where a linked folder stands, and update it in place.** `reslope status` says whether the folder or the artifact changed, and `reslope pull` brings the newer version into the folder. If both changed, it stops and you choose a side. The link file `.reslope.json` is no longer uploaded with the folder. ([details](cli/README.md#work-from-a-folder), [#67](https://github.com/puroman/reslope/issues/67))
- **Apps can sign you in through your own browser** and then show Reslope in their window. This is the server part; the apps follow. ([details](docs/APP-SIGN-IN.md), [#35](https://github.com/puroman/reslope/issues/35))

### Changed

- **Comments open inside the panel while it is open.** The arrow goes back to the same place in the list. With the panel closed, a comment still opens in a card beside its place.
- **One comment button in the bar instead of two.** It opens the panel, and the plus in the panel starts a comment. “Hide controls” moved from the bar to the “…” menu.
- **Every open comment has its pin,** not only the ones the list has loaded, and “Next” goes through all of them. A search or a filter fades the other pins, and the list says how many comments match.
- **The page moves only when it has to.** Opening a comment you can already see no longer scrolls the page, and otherwise it scrolls smoothly.
- **Mention people without leaving the text.** Type `@`, go on with the name and press Enter.
- **Drop images anywhere on the comments.** The place lights up while you drag.
- **An unsent comment stays visible,** with a dashed pin at its place and a row at the top of the list.
- **The comment panel slides in and out together with the page,** and the text wraps once, at the end. Cards, notices and the phone sheet also leave smoothly. With reduced motion, everything appears at once.
- **One mark on the commented place instead of two,** in teal, also while you choose a place.
- **“Link the version that answers this” opens a dialog,** and all rows of a comment's “…” menu look alike.

### Fixed

- **The comment panel fills the window when the bar slides away.** It left an empty strip above it.
- **The comment box stays inside its card** after a long selection. The quote is one short line, and a press shows all of it.
- **A comment on a long selection remembers its end,** so its highlight covers all of the text.
- **A comment card stays beside its place** instead of jumping to a corner of the window.
- **An image that cannot be uploaded no longer blocks a comment.** You can still close it or send the text without the image.
- **Selecting text on the page no longer hides the bar,** and on a low phone screen the list and the message box have room.
- **The bar no longer covers a commented place at the top of the page,** such as the page's own fixed menu. It steps aside while that comment is open.
- **Comments say why you cannot write:** “Comments are off for this link.” or that they are not open to your account. A draft is mentioned only if you have one.
- **Long names and quotes stay inside their row,** and the time is always visible. Times and “Whole page” read the same everywhere.
- **The full emoji list shows whole columns** in the app's own colors, and says when it is loading.
- **Moving the floating comment panel no longer selects its text.**
- **No more grey pictures for people without a photo.** Every one has a clear color.
- **The comment sheet on a phone follows your finger.** Drag it by its whole heading. It settles at the nearest height, a quick flick moves it one step, and a pull down past the lowest height closes it.
- **You see what you comment on while the keyboard is open.** On a phone the sheet shrinks to the last message and the field, and the page scrolls to the commented place.
- **Comments no longer cover each other on a tablet or a phone held sideways.** Either the panel or the card is open, and a low window gets the sheet.
- **Back closes the open comment or the sheet.** The next Back leaves the artifact. Before, the first one did.
- **The sheet handle and the quote above a comment are easier to tap,** and buttons side by side no longer take each other's taps.
- **You see that a comment is being sent,** and what went wrong if it was not. The text stays, and “Retry” sends it again.
- **Resolving a comment that someone else has just resolved** says so instead of showing an error.
- **The dot on “Activity” stands on “Activity”.** The dot on the comment button now means unread comments only.
- **The keyboard keeps its place in the comment list** after you close the search with Esc or resolve a comment.

### Upgrade steps

- Update the `api` and `web` images together. The API upgrades the database at startup. Before you go back to 0.3.0, read [what to do with the sessions of apps](docs/APP-SIGN-IN.md).

## 0.3.0 (2026-12-24)

The new look now covers every screen, uploading takes one button, the API has addresses with a version, and the database upgrades itself.

### Added

- **The database upgrades itself.** When a release needs a change, the API makes it at startup, all steps or none, and keeps your data. ([#65](https://github.com/puroman/reslope/pull/65))
- **An artifact can describe itself.** Put a `reslope.json` in its folder with the name and the capabilities it needs. They stay with the files, so a downloaded folder works the same on another server. ([details](docs/RESLOPE-JSON.md), [#69](https://github.com/puroman/reslope/issues/69))

### Changed

- **New API addresses, with a version.** Everything is under `/api/v1`, and artifacts are at `/api/v1/artifacts` instead of `/api/sites`. The old addresses and older CLIs work until 0.4. The [address list](docs/API.md) shows what stays stable. Links to artifacts don't change. ([#79](https://github.com/puroman/reslope/pull/79))
- **One “Upload” button instead of a menu.** It sits in the top bar of the library and opens the file dialog at once. To upload a folder, drop it on the page or zip it. To update an artifact, choose “Upload new version” in its own menu. ([#66](https://github.com/puroman/reslope/pull/66))
- **The “Publish this page” bookmark button is on the Setup page.** It was in the upload menu. ([#66](https://github.com/puroman/reslope/pull/66))
- **“Select” is inside “Display” on a phone.** This makes room for the upload button. ([#66](https://github.com/puroman/reslope/pull/66))
- **Who can comment is set in the Share dialog,** under “Allow comments”, on artifacts that offer this choice. It was in the options of the comment list. Who can read and write comments stays the same. ([#54](https://github.com/puroman/reslope/pull/54))
- **Easier to see, reach and read.** Fields and focus rings stand out more in both themes, and controls are at least 44 px under a finger. Nothing moves or shows through when you ask your system for less motion or transparency. ([#55](https://github.com/puroman/reslope/pull/55))
- **Sidebar and top bars:** content shows through the bars as you scroll, and the notification bell is smaller. ([#44](https://github.com/puroman/reslope/pull/44))
- **Library, shared folders and Explore:** pins are easier to see, and an official version shows as a green check with its number. On a phone, the Explore search and the bar for selected artifacts have more room. ([#47](https://github.com/puroman/reslope/pull/47))
- **Sharing:** the Share dialog, share links, view history and bulk sharing use the same controls as the rest of the app. ([#46](https://github.com/puroman/reslope/pull/46))
- **Reader:** the bar, menus and side panels stay dark and readable over a white page in the dark theme. One strip under the bar marks a retired, draft or older version. ([#48](https://github.com/puroman/reslope/pull/48))
- **Upload and editor:** progress, results and problems each show as one card. On a phone, the editor's toolbar takes two rows instead of three or four. ([#49](https://github.com/puroman/reslope/pull/49))
- **Comments and notifications:** pins, the comment box, threads and the panel use the same controls as the rest of the app, and a failed image upload is marked in red. ([#52](https://github.com/puroman/reslope/pull/52))
- **Account, administration, workspaces and Setup:** the account menu has a solid background and larger rows on a phone, and setup steps sit on cards. ([#50](https://github.com/puroman/reslope/pull/50))

### Removed

- **“Paste HTML” and the `/publish` page are gone.** Save the HTML as a file and upload it. The API, the CLI, agents and the bookmark button still accept HTML. ([#57](https://github.com/puroman/reslope/pull/57), [#58](https://github.com/puroman/reslope/pull/58))

### Fixed

- **“Upload new version” offers only what the artifact can take.** For an artifact made from one HTML file, the dialog no longer offers a folder or an archive, which the server then refused. ([#63](https://github.com/puroman/reslope/pull/63))
- **“Upload new version” is clear about documents and dropped folders.** For a PDF or Office document, the file button names only those formats. A folder or an archive dropped on an artifact made from one HTML file is refused at once, before anything is sent. ([#84](https://github.com/puroman/reslope/pull/84))
- **A click on the “Publish this page” bookmark button explains what to do.** It says to drag the button to your bookmarks bar. Before, a click offered to publish the page you were on. ([#84](https://github.com/puroman/reslope/pull/84))
- **The list for mentioning someone shows names again,** not only initials. ([#52](https://github.com/puroman/reslope/pull/52))
- **Wide tables on a phone scroll by themselves.** Before, they shrank the whole page. ([#50](https://github.com/puroman/reslope/pull/50))
- **Link cards in the Share dialog fit a phone screen.** ([#46](https://github.com/puroman/reslope/pull/46))

### Upgrade steps

No setting changes, and you do not run anything on the database yourself.

1. [Back up](SELFHOST.md#backups) the database and the files.
2. Update the `api` and `web` images together and start them. The API upgrades the database before it answers requests. For each step its log has a line with `applied migration`.
3. If the API does not start and its log says `Database migration … failed`, the database is unchanged. Start 0.2.2 again and report the message.
4. Save open edits, then reload open tabs.
5. Replace links to `/publish` with a link to the library.
6. Before 0.4, change your own scripts and any proxy rules for single addresses: `/api/sites` becomes `/api/v1/artifacts`, `/api/me/sites` becomes `/api/v1/me/artifacts`, `/api/admin/sites` becomes `/api/v1/admin/artifacts`, and most other `/api/…` addresses become `/api/v1/…`. Sign-in, connector and Slack addresses [stay where they are](docs/API.md#addresses-that-never-move).

You can go back to 0.2.2 on the upgraded database. A backup from before the upgrade can only be restored into an empty database. If you come from 0.2.0, read the [steps for 0.2.1](#021-2026-12-23) first.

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
