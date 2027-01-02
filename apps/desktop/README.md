# Reslope desktop app

One window for your Reslope servers, built on Electron. The interface ships with the app and shows the data of the server you choose. A small menu at the top switches between servers. You sign in to each server in your usual browser.

## Install the app

Look for desktop installers in the [release assets](https://github.com/puroman/reslope/releases) for 0.6.2 or later. If the version you want has no installer, you can [start from source](#start-from-source).

- **Mac with Apple silicon and macOS 13 or later.** Open the disk image ending in `-mac-arm64.dmg` and drag Reslope into Applications.
- **Debian 12 or later and Ubuntu 22.04 or later.** Run `dpkg --print-architecture` and download the matching `amd64` or `arm64` package. From the download folder, run `sudo apt install ./reslope_0.7.0_amd64.deb` with the filename you downloaded. Open Reslope from the application menu or run `reslope-app`.

- **Windows 10 or later, 64-bit, from the first release after 0.7.0.** Open the file ending in `-windows-x64.exe`. It installs for you only, without an administrator. The installer has no signature yet, so Windows may say that it protected your PC. Compare the file's SHA-256 with `SHA256SUMS` in the release, then choose **More info** and **Run anyway**. On Windows the app opens servers, and it has no library on this computer yet.

There is no installer for Intel Macs. To use an existing server, select **Add a server** and enter its address. It needs Reslope 0.3.1 or later. To work locally, choose **This Mac**, or **This computer** on Linux.

## The command reslope

The app brings the [command line](../../cli/README.md) of its own version. A new terminal finds it as `reslope`, and every update of the app updates it. **Settings** says where it is and turns it off.

- **Mac.** At its start, the app in the Applications folder puts a small file into `~/.local/bin`, or into `/usr/local/bin` if only that one is in your `PATH` and you can write there. If your terminals look in neither, **Settings** can ask macOS for a password and put it into `/usr/local/bin`. If you throw the app away, the file removes itself when it is next used.
- **Debian and Ubuntu.** The package has `/usr/bin/reslope`, for everybody on the computer. The app cannot turn that off.
- **Windows.** The installer adds `%LOCALAPPDATA%\Programs\Reslope\resources\cli\bin` to your own `PATH`, and the uninstaller removes it.

If you have a `reslope` from elsewhere, such as Bun or a source checkout, the app never changes it and does not add its own. To check or change all this without the window, for example from an agent, run the one inside the app. It answers in JSON:

```sh
/Applications/Reslope.app/Contents/Resources/cli/bin/reslope command-line       # or: on, off
```

## Open an artifact from the desktop

Sign in and open the menu on a library card or **More** in the reader. Leave the name and icon set to **Reslope** for privacy, or choose **Customize name and icon**. Anyone using the device can see a custom label, even after you sign out.

- **Mac.** Choose **Create Finder shortcut**, then choose where to save it. Open the file from Finder or drag it to the files side of the Dock. This needs the installed app in Applications handling Reslope links. You can cancel the folder picker.
- **Linux.** Choose **Create app shortcut** in the packaged app. Look in your applications menu. Each entry lives in the current user's XDG applications directory. Whether it can be pinned or placed on the desktop depends on the desktop environment.
- **Windows.** Choose **Create desktop shortcut** in the installed app. It puts a shortcut on your desktop, and you can pin that to Start or the taskbar yourself. With Chrome or Edge, use the [browser instructions](../web/README.md#install-an-artifact).

The launcher receives an opaque local key. Keep the app and its profile on the same computer. At launch, Reslope checks the original server, account and artifact. If you removed the account, sign in with the one that created the shortcut. You can retry if your browser picked another account. A shortcut opens the latest accessible version even when made in an older revision. An existing link to a specific revision still opens that revision.

Delete the shortcut file or remove the application's launcher entry to stop using it. Neither action deletes the artifact, changes its sidebar pin or revokes anyone's access.

## Start from source

From the repository root, with Bun 1.5:

```sh
bun install
bun run --cwd apps/desktop dev
```

The first start downloads Electron. Then choose **Add a server** and enter the address that you use in the browser. A server on this computer works too, for example `127.0.0.1:4310`.

- **Adding.** The app reads `/api/v1/instance` before it adds anything. It waits 10 seconds at most, reads 64 KB at most, sends no cookies and follows no redirects. The server must run Reslope 0.3.1 or newer, because older ones cannot sign in an app. If the server or the app is too old for the other, the app says which one and what to do. For plain `http:` to another computer the app asks you first, and until you agree it sends nothing.
- **Signing in.** The app opens your browser. Sign in there and approve the app, and it shows the server as you. You stay signed in between starts. If the server ends your sign-in, the app asks you to sign in again. A server without any sign-in opens at once, and the app says that sign-in isn't set up there if you want to add an account.
- **Several accounts on one server.** Open **Settings** in the menu of the server's name and press **Add account** next to the server. Your browser lets you choose the other account. If you choose one that the app already has, it says so and adds nothing. **Switch account** in the menu under your picture does the same, or opens that menu if the app has more accounts on this server. It signs nobody out. Settings lists each server once with its accounts, and says which are signed in.
- **Switching.** The top of the sidebar says which server you are in, and as whom. Click the name for the list of accounts, or press Cmd+1 to Cmd+9 (Ctrl on Linux and Windows). A click on the round mark, or Ctrl+Tab, goes to the next account. With Shift both go back. The page you leave stays open and is not loaded again.
- **The window.** It opens where and as large as it was, or on a screen that is there. It has no title bar. The empty parts of the first row move it, over the sidebar, the page and an artifact. On Linux and Windows the menu bar is under **All commands** in the menu of the server's name, or F10.
- **The menu bar** has Back and Forward (Cmd+[ and Cmd+], elsewhere Alt+Left and Alt+Right), which stay on the pages of the server, and **Open in browser** for the page on the screen. They and the zoom are off while a menu or a screen of the app is above the page.
- **With the keyboard.** F6 goes from the page to the app's own buttons at the top and back.
- **The theme** that you choose in the interface also holds for the top of the window and the app's own screens. On macOS the sidebar is see-through.
- **The sidebar.** It goes up to the top of the window, with the server in its first rows. The button there opens and closes it, like Cmd+\ (Ctrl+\). Without the sidebar the button stands at the start of the page's bar, with a dot when something waits.
- **An open artifact.** It has one bar in its own color, with Back, its name, Comments, Share, Full screen and More. The bar says if this is an older version, or if the copy on this computer differs from the one on a server. Back also works when the page hangs.
- **When there is no page.** The app says that the page is loading, that the server can't be reached, that the page stopped working, or that the server or the app has become too old for the other, and offers to try again. Then it asks the server first. The page you had open comes back as you left it, and loads only if it never arrived or has stopped working. A server can't be reached when it gives no good answer at `/api/v1/instance`, which the app asks each time it opens a page.
- **What is new elsewhere.** A dot beside the server's name says that another account has unread mentions or replies, and a triangle that one needs you to sign in. The menu says it for each account, and the tooltip of the name for the others.
- **Signing out and removing.** Both are in **Settings**, for each account. After you sign out, the account stays in the menu, so you can sign in again. Removing it also ends your sign-in on the server and deletes what the app stored for it on this computer, and the server leaves the app with its last account. If the server can't be reached, the app forgets its tokens, and the server's own list of connected applications keeps the entry until it runs out.
- **For one run.** `dev -- --server https://artifacts.example.com` opens a server without keeping it in the list. Signing in to it keeps it.

The list is in `servers.json` in the app's data folder. It holds addresses, names and whose account it is, and no secrets. If the file is damaged, the app renames it, starts with an empty list and says so. If a newer version of the app wrote it, the app says so and stops. `window.json` beside it holds the place of the window and the theme.

The app runs once. A second start shows the window of the first.

## How signing in works

[Sign in to an app through the browser](../../docs/APP-SIGN-IN.md) describes the steps between an app and a server. `@reslope/connections/sign-in` follows them, and the app adds what belongs to this computer:

- **Who starts it.** Only a button in the app's own view opens the browser. When the interface asks for a sign-in, the app opens a new session by itself if your sign-in still holds. Otherwise it shows a screen with the button. Neither a server's view nor an uploaded page can open the browser for a sign-in.
- **The way back.** The app listens on a free port of `127.0.0.1` for `GET /signed-in`, and answers with a small page of its own. Any program on this computer can find the port, so the app ignores every return without the secret `state` of this attempt. It stops listening when the attempt succeeds, fails or is cancelled, and after ten minutes.
- **The tokens** stay in the main process. No page, address or log gets them. They are in one file for each connection in `sign-ins` in the app's data folder, encrypted with a key from the system's keychain. On Linux that is GNOME Keyring or KWallet. If the system has none, the app says so and does not sign in, because it never stores them as plain text.
- **The session.** The server gives the interface a session cookie. It lies in the connection's own browser session on disk. A packed app encrypts it with the key from the system's keychain, and an app from the source does not. Page scripts cannot read it. The app checks the session on every page load. While a page is shown, what the interface asks for you waits until the app has made sure of the session, at most once a minute, or at once if the cookie has changed or the interface asks who is signed in, as it does when you come back to the window. If you sign out or remove the server meanwhile, it is never sent. If the session has ended, the app opens a new one, and the page with all you began in it stays. If the server ends a session within that minute, the request fails with a message, and the next one works. It renews the tokens about once a week.
- **Whose request it is.** The main process adds [`Reslope-Account`](../../docs/API.md#say-which-account-a-request-is-for) to what the interface itself asks from `/api/v1`, never to requests of an uploaded page. If the session has ended, the server refuses the request, so nothing is published for nobody, and the app opens a new session or asks you to sign in. Servers up to 0.3.3 ignore the header and treat such a request like a visitor's. Left out are the addresses that the API names, and `/instance` and `/explore`, which the interface asks without its cookie.
- **One more account.** For **Add account** the app asks the server to let you choose. If the person who then signs in is already there, the app ends the new sign-in and keeps the old one. It says “Signed in” in Settings from what it already knows, and asks the servers when you open Settings.
- **What is unread.** The main process asks each server for the unread notifications of each account that is signed in, through that account's own browser session. It keeps only their number, 30 at most, and marks none as read. It asks at the start, after a switch, when you open the menu or Settings, when the window comes to the front, and otherwise about every five minutes. A server gets one question at a time, none before the time that it named, and fewer while it does not answer. While the computer sleeps the app asks nothing. A question can open a new session, as a page does, and it cannot make a sign-in last longer. If the server has ended the sign-in, the app finds out here.
- **All or nothing.** After the approval the app stores the tokens, opens the session and only then says that you are signed in. The browser opens only for a server without a sign-in that still works, so a cancel never ends one. If a step fails or you cancel, the app ends the sign-in on the server and deletes the tokens, and a server that was new leaves the list. If the server is busy, the app asks again only after the time that the server named.
- **Signing out,** in Settings or in the interface, ends the sign-in on the server, and deletes the tokens and the cookies of that account only. The app shows at once that you are signed out, whatever the server answers. The account stays in the list.
- **Removing an account** stops its requests and its page, ends the sign-in on the server, deletes the tokens, clears cookies and storage, and then deletes the entry in the list, in this order.
- **What you ended stays ended.** Before the app asks the server to end a sign-in, it writes the connection's id to `clean-up.json` in its data folder. If the app quits or crashes in the middle, the next start finishes the work, and until then the connection opens no session. After you signed out, the entry stays until you sign in again, so the app can tell this from a sign-in that the server ended. The app asks the server once and waits 15 seconds at most. Then it deletes the tokens in any case, and without an answer the approval stays on the server until it runs out.
- **Closing the window** on macOS only hides it. The page, an upload, a sign-in, the questions about what is unread and the library on this computer go on. A click in the Dock, a second start of the app, a finished sign-in, a download that starts, and the servers, "Settings…" and "Add server…" in the menu bar show the window again, with the page as you left it. A window that was in full screen comes back without it. On Linux, where an app without a window can be hard to find again, closing the window quits.
- **Quitting** closes the window at once. The app itself ends when the work in progress is done, after 3 seconds at most.

`src/sign-in/flow.ts` holds the steps, `src/listener.ts` the way back, `src/secrets.ts` the encrypted files, `src/network.ts` the requests, `src/unread.ts` when to ask what is unread and `src/clean-up.ts` the list of what still has to end.

## How the app and the servers are kept apart

The window holds several separate pages, which Electron calls views:

| | The app's own view | A server's view, one for each |
| --- | --- | --- |
| **Shows** | The first two rows of the sidebar, or the button in their place, the bar over an artifact, the menu, “Add a server” and Settings | The interface for that server: the library in the whole window, and an artifact below its bar |
| **Loads** | Five files that ship with the app, and nothing else. It never leaves them | The interface from files that ship with the app, and data and previews from the server |
| **Preload script** | One. It offers the few calls listed in [`src/app/calls.ts`](src/app/calls.ts) | None |
| **Session** | Its own, in memory | One for each connection |

Both kinds run in Chromium's sandbox without Node.js. The main process answers the calls only for the app's own view, and checks the sender and every argument. A server's view has no way to call the app. The app's view lies in front of it, only as large as what it shows. Two processes never draw at the same moment, so [`src/stage.ts`](src/stage.ts) changes each part only behind another one that is finished. On macOS the sidebar is see-through, so there the app's rows leave just before it closes and come just after it has opened. The page can ask to be in front with a dialog, which darkens the whole window, and with **Full screen**. Before a reload or a quit the main process runs one fixed script in the interface's own frame, which asks whether something there is unfinished and takes only yes or no ([`src/unfinished.ts`](src/unfinished.ts)). For the sidebar button it runs three more there ([`src/sidebar.ts`](src/sidebar.ts)): they read what the page shows, whether the sidebar is open and which theme you have chosen, wait for a change, and toggle the sidebar. Of the answers the app takes only the words it knows. An uploaded page has a frame of another origin, so it can neither change nor see any of it. The app shows names from servers as plain text, without control characters, and next to the address.

## Where the interface comes from

The app never shows a web page of a server. `build.mjs` builds the [desktop version of the web interface](../web/README.md#interface-of-the-desktop-app) and copies it into the app.

| | Comes from |
| --- | --- |
| **The page** | The app. It answers the page load itself, at the server's address, with its own `index.html`. The page then has the server's origin, so cookies and live updates work as in a browser |
| **Scripts, styles, fonts and the icon** | The app, at `reslope-ui:` addresses. Only the files in a fixed list exist there, and only the interface can load them |
| **Data and previews** | The server, at addresses under its `/api/`. The interface can ask it for nothing else, not even an icon |

The app takes the place of the server for one page load at a time. Two locks keep it that way:

1. **One prepared load.** When a page load of the window starts, the app notes its exact address. That holds for every load: from the app, from the page itself, and Back and Forward. The app answers only that load of the window. Before it sends the answer, it forgets the address and gives the network back to the page. If the load ends in any other way, gets no answer within five seconds, or another one starts, the app forgets the address too. Until then no other request can go to it. Every page load that is not prepared is cancelled.
2. **No page from the network.** If a page for the window still arrives from the server, the app drops it and says that the server can't be reached.

Four addresses open in the system browser, when a person presses a link of the interface to them: `/for-agents`, `/for-agents/reference`, `/oauth/authorize` and `/activate`. **Open in browser** in the menu bar opens the page on the screen, but none of these four, because the address of an approval has a code in it. The browser is not signed in to the library on this computer, so there these links open "Connect an agent" in Settings instead. `src/interface.ts` holds the page, its content policy and the list of files. `src/server-view.ts` holds the prepared load.

## What a server's view allows and refuses

The reader shows pages that other people uploaded, and [we assume that the uploader is hostile](../../SECURITY.md#threat-model). A browser has rules that keep such a page away from other programs on your computer. Electron leaves most of them to the app, so the shell adds its own. They matter most when the server itself runs on this computer.

| | Allowed | Refused |
| --- | --- | --- |
| **Requests** of the interface | Its own files, and the server's `/api/` | Everything else |
| **Requests** of an uploaded page | The server's own address, and `https:` and `wss:` to names on the internet | IP addresses, `localhost`, names of a local network, other ports on the server's host name, and plain `http:` |
| **Leaving the page** | The pages of the interface, from the app's files. An uploaded page may embed a page from another site, such as a video | New windows, and any other address in the view or in the reader. An uploaded page that sends itself elsewhere ends as an empty frame |
| **Links to another server** in your list | An artifact or a collection opens in the app, at that server, one for each click, Enter or Space. If you have several accounts there, one that is signed in opens it | Every other address there follows the next row |
| **Links from the browser** (`dev.reslope.desktop:/open?url=…&account=…`) | An artifact (`/s/…`) with its version and discussion, at a server in your list. With several accounts there the page's own one opens it, or the app asks. For any other server the app only fills in the address under **Add server**. A link signs in, sends and changes nothing | Shared links and collections, whose address is a secret, this library, `localhost`, and addresses with a user name. While the app waits for your answer, only a later link to the same server counts, in place of the first. If the page there has something unfinished, the app asks before it opens. An uploaded page that someone has clicked in can ask for the same, until the person leaves it |
| **Links to other sites** | Open in the system browser, one for each click, Enter or Space | Links that a page opens by itself, links to local addresses or to the server's host name, and links with a user name or password in them |
| **Permissions** | Copying to the clipboard and full screen, for the interface, because “Copy link” and the reader's full screen need them | Everything else, and everything for uploaded pages: notifications, location, camera, microphone, reading the clipboard, devices |
| **Downloads** | From the page in front | From a page behind another one, or behind a menu or a screen of the app |
| **Dialogs** | None | `alert` and `confirm` do nothing, in uploaded pages too, because a dialog would cover the whole window. Electron has no `prompt` |
| **Asking before leaving** | Before **Back** in the strip, **Back** and **Forward** in the menu bar, with their keys or the mouse's side buttons, **Reload page**, **Open on …** after Get or Send, a link from the browser or another server, and before you quit in the app, it asks the pages whether something is unfinished, such as a title or an upload. If so, the app itself asks you. Quitting is **Quit** in the menu bar, **Restart to update** and, on Linux, closing the window. A second press while the question is there quits | A page cannot ask "Leave without saving?" by itself, or stop a reload, its removal or the end of the app. One that does not answer within half a second counts as finished. A link and **Open on …** wait two seconds. A quit from the Dock, a logout or a shutdown never asks, so that the app cannot hold it up |

The app has no tabs. A link of the interface that asks for one opens in the same view, and **Back** leads back.

The interface and the uploaded pages run in Chromium's sandbox and have no access to Node.js or to the app. The app adds nothing to a preview, and the server's own policy for it stays as it is.

The app contacts only your servers, and GitHub, where it looks for [updates](#updates) at its start and once a day. To turn that off, use the switch in **Settings**. Then it asks GitHub only when you press "Look now". On Linux and Windows, Chromium would load spell-check dictionaries from a Google server. The app has English ones inside instead, and its spell checker asks nobody. It works when English is the first language of your system. With another one, and when you run the app from the source, there is no spell checking. macOS has its own, for its own languages.

Each connection has a browser session of its own, named by the connection's id. Cookies and storage of two servers, or of two accounts on one server, never mix. They stay on disk until you remove the server. A comment that you have not sent yet is there too, until a week after you last opened it, so that it is still there after a quit. A crash can cost the last seconds. Signing out removes unsent comments, recently viewed artifacts, pins and folders kept here, and nothing shows them any more. Chromium can keep the text in its files, so the next start deletes these files, unless you have signed in again before. The theme, the view and the size and place of the panel stay until then. If no page of that account is open or it does not answer, they go at once. When a session only expires, the comment waits until you sign in again. The session of a server that is open for one run lives in memory.

The rules are in [`src/rules.ts`](src/rules.ts), and [`src/guard.ts`](src/guard.ts) applies them to a view.

## What is not there yet

- **"Switch account" on a page that you may not open.** It signs you out first, as in the browser. The one in the menu under your picture does not.
- **Links to other sites from a touch screen.** Only a mouse and the keyboard count as a click.
- **Documents.** Inline previews depend on the browser’s PDF support inside a sandbox. Use **Download original** if a preview is unavailable.

## Known limits

An uploaded page chooses where its links go, and Electron advises against opening addresses from untrusted pages in the system browser. Before the shell opens one, it checks only that the address is `http:` or `https:`, has no user name or password and has a public host name other than the server's, and that you pressed a mouse button, Enter or Space within the last second. One press opens one address. The shell does not check the site itself, and it does not ask first.

A page can still use WebRTC to open a bare connection to a port on this computer. In our trial such a connection arrived, and no data came back. The settings we tried did not stop it.

A page can call `print()`, even from behind another one. The system's print dialog then opens over the app. Electron has no setting that stops it.

## Checks

```sh
bun run --cwd apps/desktop typecheck
bun run --cwd apps/desktop test
bun run --cwd apps/desktop test:electron
```

`test:electron` starts the app several times and opens a real window each time. It takes a few minutes. In `electron.test.mts` the servers have only an API, and it fails when the app asks one for anything else. A hostile page tries to get out, as an upload in the reader and as if it were the interface itself. Then the test adds servers, switches between them, removes one, ends the processes of pages and starts the app again. On Linux without a screen, put `xvfb-run -a` in front. Two tests there need Openbox, a window manager.

`open.test.mts` opens every kind of artifact, and links between two real servers. It needs PostgreSQL like the next one.

`sign-in.test.mts` signs in to a real server from this checkout, with the API's test identity provider. It needs Docker for PostgreSQL 18, or the address of one in `RESLOPE_TRANSPORT_TEST_DATABASE_URL`. The tests never use your keychain: on Linux they use Chromium's password store for tests, and elsewhere a key of their own takes its place.

### Picture tour

With the same PostgreSQL setup as `sign-in.test.mts`, run these commands from the repository root. Choose an empty directory for the pictures. On Linux use a display large enough for the widest window.

```sh
bun run build:archive
xvfb-run -a -s "-screen 0 1600x1000x24" bun apps/desktop/test/tour.mts /tmp/reslope-tour
```

On macOS leave out `xvfb-run` and its options. To take only part of the tour, add one or more name prefixes after the directory, such as `add- sign-` or `move-`. Use separate output directories and one Electron run at a time on the same machine.

Open `index.html` for the sheets and original PNGs. Each name gives the state, theme, window size and zoom percentage. Sizes include the space for the Linux menu bar, which the pictures omit. The tour signs in twice and times switching accounts. It then sends each state to the app’s own view over the test hooks so that brief messages stay up for a picture. The page behind them is a test account’s library. In the `sidebar-` pictures it stands at the top of the window, with its sidebar open or closed. The 200% pictures use Electron zoom. A Mac setting drawn on Linux shows the wording and layout only.

`measurements.json` gives the startup and switching times in milliseconds, layout shifts and overflow. The largest window at 100% and the smallest at 200% also record Tab order, accessible names and roles, and whether each focused control has a visible outline in the light theme.

## The PostgreSQL for a library on this computer

The app will carry its own PostgreSQL to keep a library without a server. This builds and checks it for the computer you are on, macOS or Linux:

```sh
bun run --cwd apps/desktop postgres
```

It takes the source from postgresql.org, compares its SHA-256, keeps only the files the app needs and puts the archive in `postgres/out`, with its SHA-256 beside it and all licences inside. You need a C compiler, `make`, `bison`, `flex`, `perl`, `curl` and `xz`. The test unpacks the archive elsewhere, makes a database, asks it something over its socket and stops it.

The result needs macOS 12, or a Linux with glibc 2.34, such as RHEL 9, Debian 12 or Ubuntu 22.04. Built on a newer system, it can need a newer glibc. For a new release of PostgreSQL, change the version and the SHA-256 at the top of `postgres/build.sh`.

When a pull request changes these files, GitHub builds the two archives for Linux in Ubuntu 22.04 and tests them. The one for macOS is made on a Mac with the command above, because GitHub can take very long to find a Mac. Only a change to `package/` or to the workflows of the app waits for one, and tries the whole app there.

## The folder for a library on this computer

This puts everything that such a library needs into `parts/dist/local`, for the computer you are on, and then starts the server from a copy of it:

```sh
bun run --cwd apps/desktop parts
```

| In the folder | Where its version is kept |
| --- | --- |
| `bin/bun`, which runs the server | `packageManager` in the root `package.json` |
| `bin/reader`, which opens uploaded archives | `parts/reader.sh`, for libarchive |
| `bin/keeper`, which runs PostgreSQL | `keeper/keeper.c`, part of this repository |
| `postgres/` | `postgres/build.sh` |
| `server/`: the server and the web app, sharp, PDFium and the files that the server reads | `bun.lock` |
| `LICENSES.txt`, the terms of all of them | `licenses/`, `parts/licenses/` and the packages |

The packed app carries the folder beside its archive. PostgreSQL, the keeper and the reader are built only when their sources have changed. On Linux the reader needs Debian or Ubuntu with `zlib1g-dev`, `libbz2-dev` and `liblzma-dev`, because libarchive is linked into it. On macOS it uses the system's.

The folder needs macOS 13, as Bun does, or a Linux with glibc 2.34 and the `libstdc++` of the system.

`parts/files.mjs` lists what may be in the folder, with the number of files and the most they may weigh. Packing fails when a file is new, lost or much larger, or when a program is for another processor or takes a library from elsewhere. If the change is right, change the list. After a new version of Bun or libvips, packing fails until `bun apps/desktop/parts/licenses/gather.mjs` has written its notices: the terms and the exact sources of all that is linked into them. For ported code Bun names no commit, so those terms are the newest ones.

### Another libvips

libvips is under the LGPL, so a person can put another build of it into the app. It is one file in `Reslope.app/Contents/Resources/local/server/app/node_modules/@img/sharp-libvips-darwin-arm64/lib`. The new file needs the same name and an interface that fits. Then the file and the app are signed again on that Mac:

```sh
lib=$(ls Reslope.app/Contents/Resources/local/server/app/node_modules/@img/sharp-libvips-darwin-arm64/lib/*.dylib)
codesign --force --sign - "$lib"
codesign --force --sign - --preserve-metadata=entitlements,flags,runtime Reslope.app
```

`test/mac/run.sh` does this with a newer libvips in an app that was packed here. An app signed by a developer has not been tried, and one signed again like this gets no updates.

## Packing the app

This makes the app as people will install it, for the computer you are on, and tries it. It makes the parts first, so that none of them is an old one:

```sh
bun run --cwd apps/desktop package
```

It is in `package/dist/app`: Electron, the app in one archive, the folder above and all terms. On macOS its signature names no developer, so it is for this computer only.

`package/package.mjs` uses `@electron/packager`, which Electron's own tools are built on. Electron itself comes from its releases on GitHub, and has to have the SHA-256 that its npm package names. The test runs a second app that differs only in its first file, so that nothing shows on the screen.

`fuses` in the same file says what Electron allows in the packed app. It cannot run as Node, and takes no `NODE_OPTIONS` and no debugger for its main process. It does not start with Chromium's switches for remote debugging and for a log of the network, which no fuse covers. That closes only the easy ways to read a session: a program that runs as you can still do worse. It loads its code only from the archive, and on macOS only if that has not changed. Cookies that an older app wrote without encryption stay valid. An app from the source cannot read encrypted ones, and opens new sessions with its sign-ins.

On Linux without a keyring, Chromium encrypts the cookies with a key that is the same everywhere, so they are not protected there. On macOS, an app that you packed yourself can ask for the keychain again after each build, because its signature is a new one.

`package/sign.mjs` signs every program and library for macOS's hardened runtime, and then checks each one, and that no other file has changed. Only Electron's own programs and Bun may make code while they run, which JavaScript needs. PostgreSQL, the keeper and the reader may not. An app that you packed yourself names no developer. All its programs may also load libraries that somebody else has signed, because macOS cannot see otherwise that they belong together. In a [release](#signing-for-macos), each program may load only libraries of the same developer and of macOS.

The app needs a Mac with an Apple processor and macOS 13, Linux with glibc 2.34, or Windows 10 with an x64 processor. There is none for Intel Macs, and macOS says there that the app is not supported.

`identifier` in `package/package.mjs` is the app's name for macOS. It is final: macOS would take an app with another one for a different app, and would not replace the old one with it. The data folder does not depend on it: it is `Reslope`, also when you start the app from the source.

### The files that people download

After `package`, this puts the app into a disk image and a ZIP on macOS, or into a `.deb` on Linux, and compares what is inside with the app. [Windows](#the-installer-for-windows) has commands of its own.

```sh
bun run --cwd apps/desktop installers
```

They are in `package/dist/installers`. `package/installers.mjs` uses only tools of the system: `hdiutil` and `ditto`, or `dpkg-deb`. The window of the disk image is in [`package/image`](package/image): change `window.html`, then run `draw.mjs`, and `layout.py` if the size or the places of the icons change.

The `.deb` is for Debian 12, Ubuntu 22.04 and newer releases: `sudo apt install ./reslope_<version>_amd64.deb`. It puts the app in `/usr/lib/reslope`, and the command `reslope-app`, the icon and the entry in the menu in their usual places. `/usr/bin/reslope` is the [command line](#the-command-reslope). The package makes it only if nothing is there, and its removal takes only its own. Since Ubuntu 24.04, only programs with an AppArmor profile can open the namespaces that Chromium's sandbox needs. The package installs such a profile where AppArmor can read it. The profile restricts nothing, and additions of your own go in `/etc/apparmor.d/local/reslope`. If they have a mistake, the profile cannot be loaded, and the installation says so. Removing the package removes the profile, but never your data folder with the library.

#### The installer for Windows

On Windows with an x64 processor, Bun 1.5 and [NSIS](https://nsis.sourceforge.io) 3.10, these make the app and its installer. In another place than `Program Files (x86)`, name `makensis.exe` in `MAKENSIS`.

```sh
bun run --cwd apps/desktop package:windows
bun run --cwd apps/desktop installers:windows
```

`package/windows.nsi` puts the app into `%LOCALAPPDATA%\Programs\Reslope`, adds it to the Start menu and to the list of installed apps, and registers the links with which a browser opens the app. An update replaces the whole folder, so the installer takes no other one. It never ends an app that runs: it asks the person to quit it, and with `/S` it ends with 2. Removing the app keeps your data folder, `%APPDATA%\Reslope`.

The app carries no library, because PostgreSQL's build, the keeper and the archive reader are only for macOS and Linux. Neither the app nor the installer is signed. `package/windows.test.mts` installs, starts, updates and removes the app. Only the workflow runs it, because it changes the computer.

`package/installed.test.mts` starts the installed app, on Ubuntu with that rule. Only the workflow runs it, because it needs the app installed and shows its window.

### Updates

**Settings** shows the version of the app, and has a button to look for a newer one and a switch to let the app do that by itself, at its start and once a day. A packed app has this. Whether the switch is on before a person has touched it is one line, `looksByItself` in `src/updates.ts`, and it is on. The answer of the person is in `updates.json` in the data folder.

- **What it asks.** `releases.json` of the newest release on GitHub. The request has no cookie, says only "Reslope", and has nothing about the person, the computer or their servers. GitHub sees the internet address, as with every request. For the download, macOS itself asks for the list once more and gets the file. It adds the versions of the app and of the system, and the language, and it keeps the cookies that GitHub sets and sends them again at the next download. The app cannot turn that off.
- **On macOS** the app downloads a newer version from there, and "Update" appears at the top of the window. "Restart to update" in Settings installs it and opens the app again, and quitting installs it too, also when the switch is off and the person has only pressed "Look now". The app stops the library first, so the new version finds a database that was closed well, and [copies that](#running-a-library-on-this-computer) before it opens it. Electron's `autoUpdater` replaces the app. It takes only an app with a signature of the same developer, so the app does not compare a SHA-256 of its own, which would come from the same place as the file. An ordinary local build has no matching developer signature and cannot install the published update. After a download that failed, Settings also opens the page of that version, and the app tries it again only at its next start or when the person looks.
- **Outside the Applications folder, and on Linux and Windows,** the app only says that there is a newer version, and opens its page in the browser.
- **An older version** in the list is no update, so a release that is taken back changes nothing for those who have it. macOS also refuses an app that is older than the one it would replace, whatever the list says.

To try it from the source, name a list of your own: `bun run --cwd apps/desktop dev --versions=http://127.0.0.1:8000/releases.json`. `package/release.mjs` shows what is in it.

**Every release after the first one with the desktop app needs all the desktop files and `releases.json`**, even when only the server changed. Installed apps look in the latest release only. Without the list they find no update.

#### Try an installed update on a Mac

On an idle Apple silicon Mac with a signed-in desktop session and over 12 GB free, run these from the repository root after [installing dependencies](../../CONTRIBUTING.md#try-a-change-locally):

```sh
bun run --cwd apps/api build
bun apps/desktop/parts/pack.mjs
bun apps/desktop/test/mac/updates.mts
```

The test packs two versions of this checkout under a new name and bundle identifier. It puts the first in its own folder under `~/Applications`. Both use the same throwaway data folder, a loopback feed and an ad-hoc signature with an explicit identifier requirement. They use a synthetic sign-in and a substitute for the keychain. The runner removes the apps, data and updater cache when it finishes.

On macOS 27.2.1, Electron’s `autoUpdater` downloaded 1.0.1 and replaced 1.0.0 both ways. **Restart to update** reopened the installed app automatically. After a normal quit, the next launch opened 1.0.1. Both times the library stopped cleanly, copied its database before opening and removed the copy afterward. The saved artifact and sign-in data survived.

The app and library opened with a missing list (404) or an offline feed. The same version and an older one triggered no download. Turning checks off stopped requests, and a copy outside Applications only announced the newer version. A truncated ZIP and a signed app with a different signing identifier both left the installed version intact.

This does not prove an update between two published Developer ID releases, notarisation, delivery through GitHub or access to the system keychain.

### For a release

The tag of a release starts `.github/workflows/desktop-release.yml`. To run it again for an unpublished tag, use the tag's name in place of `vX.Y.Z`.

```sh
gh workflow run desktop-release.yml --ref main -f tag=vX.Y.Z
```

It takes only a tag on `main`. It builds the app from that tag on GitHub's own Macs, Linux and Windows machines, tries it there, signs the one for macOS and has Apple check it. Then it leaves a draft of the release with the files, their SHA-256 and the list for [updates](#updates). The draft has no notes and is not marked as the latest release. If the final upload fails, the draft may have only some of the files. Run the workflow again before publishing. A second run replaces the files of the draft and keeps any notes. It never touches a release that is published.

Only a person can publish the draft, and [CONTRIBUTING.md](../../CONTRIBUTING.md#publish-a-release) says when.

On macOS the workflow does not run `sign-in.test.mts` and `open.test.mts`, which need Docker. Run them on a Mac yourself, on the commit of the tag.

#### Keep the installers private until publication

Anyone signed in with read access to the repository can download [Actions artifacts](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/download-workflow-artifacts). Each job encrypts its files with GnuPG before passing them to the next job, including the unsigned Mac ZIP. GitHub keeps the encrypted files for one day. A pull request or a run of the build workflow by itself keeps no installers.

Before the first run, create a dedicated OpenPGP key pair for file transfer in an empty, temporary GnuPG home. Use a key that can encrypt and requires no passphrase on the runner. Set these two values together, specifying the new key's fingerprint in each command. Pipe the private export directly into the secret store.

| Name | Where to set it | Value |
| --- | --- | --- |
| `DESKTOP_TRANSFER_PUBLIC_KEY` | Repository variable | The public key from `gpg --armor --export "$fingerprint"` |
| `DESKTOP_TRANSFER_KEY` | Secret in the `desktop-release` environment | The output of `gpg --export-secret-keys "$fingerprint"` in Base64 on one line |

Restrict the environment to the branch `main` and tags `v*`. Only the decryption step of `sign`, `gather` and `draft` receives the transfer secret. Only `draft` can write to the repository. If you replace the keys or the artifacts expire, rerun the whole workflow so every job uses the same pair.

#### Rehearse signing before a release

In **Actions → Desktop app for a release → Run workflow**, choose `main`, leave the tag empty and select **Sign and test the Mac app from main without creating a release**. The same command from a terminal is

```sh
gh workflow run desktop-release.yml --ref main -f rehearse=true
```

This uses the commit on `main` when you start the run. It builds and tests only the Mac app on GitHub, uses the real certificate and sends the app and disk image to Apple. As in a release, the build passes the encrypted ZIP to the signing job.

The rehearsal ends after **Try the signed app**. It uploads no signed files to GitHub and creates no tag or draft. Only a real release tests the packages for Linux and Windows, collects the files and update list (`gather`) and creates the draft (`draft`). An empty tag alone fails the check.

#### Signing for macOS

The job `sign` takes the app that was tried before. `package/release-mac.mjs` signs it in the name of the developer, sends it to Apple, and puts Apple's answer into it, so that a Mac without internet can open it. The same happens with the disk image. Then it unpacks both files and asks Gatekeeper, which decides on each Mac whether an app may open. After that, the job starts the signed app and its library.

Only the signing step gets the five Apple secrets below, all in `desktop-release`. The certificate is in a keychain of its own, which the job deletes when Apple has answered. If a secret is missing, the job says which one. Add it and retry the failed job while its inputs are available.

| Secret | What it is |
| --- | --- |
| `DESKTOP_CERT_P12` | The certificate "Developer ID Application" with its private key, exported as a `.p12` file, in Base64: `base64 -i certificate.p12` |
| `DESKTOP_CERT_PASSWORD` | The password of that file |
| `NOTARY_KEY_P8` | A team key for the App Store Connect API: the text of its `.p8` file |
| `NOTARY_KEY_ID` | The ID of that key |
| `NOTARY_ISSUER_ID` | The issuer ID above the list of the team keys |

Apple mostly answers within minutes. For the first app of a developer it can take hours, and the job waits for three. After that, start the failed job again.

## The keeper of the database

The app runs its own PostgreSQL for a library on this computer, but PostgreSQL does not notice when the program that started it crashes or is killed. The keeper, a small program in C between the two, stops the database as soon as the app is gone, and stops one that is left over before it starts the next. It also keeps two copies of the app from opening the same library.

The app has to give the database a new, private folder for its socket at each start, and removes the older ones after the keeper has said `ready`. The folder that holds them belongs to one library only, because another library's socket in it would go too. PostgreSQL leaves its number beside the socket when it is killed, and refuses to start if another program has that number by then.

`keeper/keeper.c` says how. `bun run --cwd apps/desktop keeper` builds it and ends each program in every way, on macOS or Linux. It needs a C compiler and the archive from `bun run --cwd apps/desktop postgres`.

## Running a library on this computer

`src/local` starts the keeper with the database, then the server, and watches them. A packed app has the parts inside. From the source, a switch says where they are, and without it there is no "This Mac", or "This computer" on Linux, in the switcher:

```sh
bun run --cwd apps/desktop parts
bun run --cwd apps/desktop dev -- --local-parts=parts/dist/local
```

- **In the app's data folder.** `library` holds the database, the files, the address and the tokens of agents, for this person only. Only the first start makes something there: it makes the database beside its place and renames it when it is whole. Later starts repair and remove nothing. If the database is gone but the files are there, the app does not make a new one. `this-computer.log` has what the app, the database and the server say, up to 1 MB.
- **Its place in the app** is the first in the switcher, in the menu "Servers" and for the number keys. Nothing starts before a person chooses it. From then on it runs until the app quits, also behind a server, and the next start of the app starts it only if it was on the screen. Its page is the app's interface in a view like a server's, with a browser session of its own and no preload script. It cannot be removed, and it has no sign-in: if the session is lost, "Sign in" starts the library again, because each start opens one, and the page stays as it was. If another program has taken the port during a restart, the library gets another address, and with it a new page.
- **In Settings** it has a part of its own: how it is and since when, "Restart", the log, and the data folder with what it takes and what is free on its disk.
- **A start that takes long** has no limit, because a database can need its time to repair itself. After half a minute the app says so and offers the log and "Restart". That stops the library as a quit does, and what the database had begun to repair begins again.
- **Opening at login** is a switch there, on macOS only, and it is off until a person turns it on. Turning it on needs a library, turning it off does not. The app then starts the library without a window, also if a server was on the screen last. If the library does not start or stops for good while there is no window, the window comes up and says why. It is a login item of the system, so macOS can ask for an approval, and it works reliably only in a signed and notarised app.
- **Agents.** "Connect an agent" in Settings gives Claude Code, Codex or Cursor a personal token of the library, with full access. The app shows one command, or for Cursor a part of its settings, and changes no other program's settings itself. Nothing in the command is secret: it starts `agent-bridge.mjs` with the app's own Bun and the file of the token, `library/agents/<agent>.json`. `DO_NOT_TRACK` in it keeps Bun from sending crash reports to its makers. The bridge is [`reslope mcp`](../../cli/README.md), and reads two files for each request: the token, and `library/running.json` with the server's address, which is there only while the library runs. It connects to 127.0.0.1 only, through no proxy, and follows no redirect. The folder that an agent works in can be somebody else's, so the command keeps Bun from reading a `.env`, `bunfig.toml`, `tsconfig.json` or `jsconfig.json` there or above it. They could make it run other code with the token. If the library does not run, it sends nothing and says "Reslope is not open". An agent cannot open the app.
  - "Disconnect" ends the token in the library and then removes its file. If the library does not answer, the agent stays in the list. The entry in the agent's own settings stays too, and works again when the person connects the agent again.
  - The tokens are in the library folder, so a backup of it holds them too.
  - After a crash of the app, `running.json` stays until the next start. The bridge does not use it when the process in it is gone. In the rare case that another process has got the same number and another program the same port, that program would get the token.
  - The command has the place of the app in it. After the app has moved, remove the old entry, for example with `claude mcp remove reslope-this-mac`, and copy the command again.
  - An agent that runs its tools in a sandbox without a network cannot reach the library from there.
- **Send and Get.** Send takes an artifact and its versions to a server. Get brings the newest version of an artifact from a server, the first time as a private artifact here and later as one new version of it, and leaves the older ones there. [`src/links`](src/links) does both: `index.ts` keeps `library/links.json`, and `moves.ts` what runs and what the window shows. The window is drawn by the app's own view above the page, and only that view can start or stop a move.
  - The interface asks for the window with `/api/desktop/move?artifact=<slug>`, in this library and on the page of a server. It names the artifact and nothing else, and the app looks up the rest. An uploaded page gets nothing for that address, and no page can start a move.
  - The app writes into the page of this library which artifacts are on a server: the state, the server's name and what runs. The page of a server hears that only about its own artifacts that its account has here, and as soon as there is a library. The app writes no address and no account. The interface makes the line in the menus and the word on the card from that. The app compares an artifact when the reader has read it, which it also does after a new version, and all of them when the window gets the focus, at most every five minutes.
  - A first Get asked for on a server's page starts the library if nobody has. If the server gives no answer, nothing is here yet, and the same button goes on.
  - A Get replaces nothing. If the artifact changed here first, the window says that it was changed on both sides.
  - If both sides changed, the person chooses. **Keep mine** adds the versions from here on top of the one there. **Take theirs** first saves the version from here as a private artifact of its own. A button gives back the version of the server that it was drawn for, and with another one there nothing starts.
  - If a server refuses a version for its size, the window offers to skip it. It stays here, and the later ones go. The newest version cannot be skipped.
  - A Send or a Get goes on while the window is closed. A quit ends it by its signal, and only the person starts it again. A Send goes on after the last version that the server has.
  - A button gives back the move and the state that it was drawn for. If a comparison has found something else meanwhile, nothing starts and the window shows what is.
  - Each start of the library closes the engine of the run before it, which never writes again, and reads `links.json` anew. So a backup can take its place while the library is stopped.
  - If `links.json` cannot be read, the library runs as always, and only this window says so. The app never writes over such a file.
- **States.** `starting`, `running` and `stopped`, with a reason: the disk is full, another copy of the app has the library open, a newer version has used it, a part of the app is missing or damaged, or something else, which the log explains. After a failure the app starts everything again, up to three times and after longer pauses. It does not when another try would end the same way. A library that is in use can belong to this app's last run, which may still be ending, so the app waits up to 30 seconds for that one.
- **Before an update.** `opened-by.json` in the library says which version opened it last. Before another one opens it, the app copies the database to `database-18.before-update`, and removes the copy as soon as the library is open. On a Mac's own disk (APFS) the copy shares its bytes with the database and takes no space: 775 MB took 0 MB and half a second. On most Linux disks (ext4) it is a full copy: the same database took its whole size and about 2 seconds. If there is too little space for that, or the copy fails for another reason, the app says so, and the person can open the library without one. There is no way back then. The copy counts only once `opened-by.json` says that it is whole, and it loses its name before it is removed, so half a copy never comes back. If nobody can read that file, the copy that is there stays. A library that no version has opened yet has nothing to copy. A database whose folder or `pg_wal` is a link to another place gets no copy, and the app says that. If the new version cannot open the library, the screen offers to put the copy back, and names the version that can open it. Nothing that the person made is lost then, because the copy is from after their last change.
- **Quitting** closes the window at once, stops the server and then the database, and waits 15 seconds at most. A server that hangs is killed after 6 seconds. The database goes on ending without the app if it needs longer, and then the keeper uses force. The log says when a stop was not clean.
- **The address** is a name of its own under `reslope.localhost` with a port that is kept, so the browser storage stays. Another program can have the port, and then the app takes a new one and keeps that. The app makes Chromium look for these names only at 127.0.0.1, because another program could answer at `::1`.
- **The session.** The server's proof goes from its pipe into a browser session that only the library has, and nowhere else. From the moment when the library's server ends or is asked to end, nothing is sent to its address, because another program can have the port. After a crash the system tells the app a moment later, and a request in that moment can still leave. The next start ends the session that such a request shows.

While it does not run, the app's own view shows the steps of the start, or why and when it stopped, and the page waits behind that as the person left it.

`bun run --cwd apps/desktop test` checks the states with programs that only pretend, and `test:electron` their screens. After `parts`, this runs the real ones, kills each of them, fills a small disk (on macOS) and starts the app itself:

```sh
bun run --cwd apps/desktop test:local
```

### All that needs macOS

Run the [installed update test](#try-an-installed-update-on-a-mac) separately. `test/mac/run.sh` runs the other Mac checks, for one that nobody works at: the window tests, the library, the packed app, 30 quits and another libvips. It needs the PostgreSQL of the section above, 12 GB of free space and `bun` on the `PATH`. It does not start, or stops before the next part, while Xcode, Swift or an Android emulator works there. The first three parts need an unlocked screen. With `gui` it needs a clone on the disk of the system, not a worktree with its git data on another one. The app has no Dock icon and never takes the focus, and the run stops if it does.

`test/mac/window.mts <folder>` is for a person: it takes pictures and a film of the window, whose material and round buttons only macOS draws, and says what to look at and what to try by hand. There the app does come to the front.

```sh
apps/desktop/test/mac/run.sh          # All parts, or `from 5`
apps/desktop/test/mac/run.sh gui      # The same over ssh, in the session of the person who is signed in
```
