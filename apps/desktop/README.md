# Reslope desktop app

One window for your Reslope servers, built on Electron. The interface ships with the app and shows the data of the server you choose. A small menu at the top switches between servers. You start the app from the source for now, and it cannot sign in yet.

From the repository root, with Bun 1.5:

```sh
bun install
bun run --cwd apps/desktop dev
```

The first start downloads Electron. Then choose **Add a server** and enter the address that you use in the browser. A server on this computer works too, for example `127.0.0.1:4310`.

- **Adding.** The app reads `/api/v1/instance` before it adds anything. It waits 10 seconds at most, reads 64 KB at most, sends no cookies and follows no redirects. The server must run Reslope 0.3.0 or newer. For plain `http:` to another computer the app asks you first, and until you agree it sends nothing.
- **Switching.** Use the menu at the top, or Cmd+1 to Cmd+9 (Ctrl on Linux and Windows). The page you leave stays open and is not loaded again.
- **When there is no page.** The app says that the page is loading, that the server can't be reached, or that the page stopped working, and offers to load it again. A server can't be reached when it gives no good answer at `/api/v1/instance`, which the app asks each time it opens a page.
- **Removing.** Open **Settings** in the same menu. This also deletes what the app stored for that server on this computer.
- **For one run.** `dev -- --server https://artifacts.example.com` opens a server without keeping it in the list.

The list is in `servers.json` in the app's data folder. It holds addresses and names, and no secrets. If the file is damaged, the app renames it and starts with an empty list. If a newer version of the app wrote it, the app says so and stops.

## How the app and the servers are kept apart

The window holds several separate pages, which Electron calls views:

| | The app's own view | A server's view, one for each |
| --- | --- | --- |
| **Shows** | The strip at the top, the menu, “Add a server” and Settings | The interface for that server, below the strip |
| **Loads** | Four files that ship with the app, and nothing else. It never leaves them | The interface from files that ship with the app, and data and previews from the server |
| **Preload script** | One. It offers the few calls listed in [`src/app/calls.ts`](src/app/calls.ts) | None |
| **Session** | Its own, in memory | One for each connection |

Both kinds run in Chromium's sandbox without Node.js. The main process answers the calls only for the app's own view, and checks the sender and every argument. A server's view has no way to call the app or to draw over the strip. The app shows names from servers as plain text, without control characters, and next to the address.

## Where the interface comes from

The app never shows a web page of a server. `build.mjs` builds the [desktop version of the web interface](../web/README.md#interface-of-the-desktop-app) and copies it into the app.

| | Comes from |
| --- | --- |
| **The page** | The app. It answers the page load itself, at the server's address, with its own `index.html`. The page then has the server's origin, so cookies and live updates work as in a browser |
| **Scripts, styles, fonts and the icon** | The app, at `reslope-ui:` addresses. Only the files in a fixed list exist there, and only the interface can load them |
| **Data and previews** | The server, at addresses under its `/api/`. The interface can ask it for nothing else, not even an icon |

The app takes the place of the server for one page load at a time. Two locks keep it that way:

1. **One prepared load.** Before a load, the app notes its exact address and a value that is used once. It answers only a load with both, forgets them, and gives the network back to the page before it sends the answer. If the load ends in any other way, or gets no answer within five seconds, the app forgets it too. For Back and Forward, Chromium repeats an earlier load and cannot carry a new value, so there the app goes by the address and by what Chromium says about the navigation. Every other page load of the window is cancelled.
2. **No page from the network.** If a page for the window still arrives from the server, the app drops it and says that the server can't be reached.

When the interface goes to another of its pages with a full page load, the app stops that and opens the address from its files. Four addresses open in the system browser instead, when a person presses a link of the interface to them: `/for-agents`, `/for-agents/reference`, `/oauth/authorize` and `/activate`. `src/interface.ts` holds the page, its content policy and the list of files. `src/server-view.ts` holds the prepared load.

## What a server's view allows and refuses

The reader shows pages that other people uploaded, and [we assume that the uploader is hostile](../../SECURITY.md#threat-model). A browser has rules that keep such a page away from other programs on your computer. Electron leaves most of them to the app, so the shell adds its own. They matter most when the server itself runs on this computer.

| | Allowed | Refused |
| --- | --- | --- |
| **Requests** of the interface | Its own files, and the server's `/api/` | Everything else |
| **Requests** of an uploaded page | The server's own address, and `https:` and `wss:` to names on the internet | IP addresses, `localhost`, names of a local network, other ports on the server's host name, and plain `http:` |
| **Leaving the page** | The pages of the interface, from the app's files. An uploaded page may embed a page from another site, such as a video | New windows, and any other address in the view or in the reader. An uploaded page that sends itself elsewhere ends as an empty frame |
| **Links to other sites** | Open in the system browser, one for each click, Enter or Space | Links that a page opens by itself, links to local addresses or to the server's host name, and links with a user name or password in them |
| **Permissions** | Copying to the clipboard and full screen, for the interface, because “Copy link” and the reader's full screen need them | Everything else, and everything for uploaded pages: notifications, location, camera, microphone, reading the clipboard, devices |
| **Downloads** | From the page in front | From a page behind another one, or behind a menu or a screen of the app |
| **Dialogs** | None | `alert` and `confirm` do nothing, in uploaded pages too, because a dialog would cover the whole window. Electron has no `prompt` |
| **Asking before leaving** | None | A page cannot ask "Leave without saving?" or stop a reload, its removal or the end of the app. Text that was not saved is lost |

The interface and the uploaded pages run in Chromium's sandbox and have no access to Node.js or to the app. The app adds nothing to a preview, and the server's own policy for it stays as it is.

Each connection has a browser session of its own, named by the connection's id. Cookies and storage of two servers, or of two accounts on one server, never mix. The sessions live in memory for now and end with the app.

The rules are in [`src/rules.ts`](src/rules.ts), and [`src/guard.ts`](src/guard.ts) applies them to a view.

## What is not there yet

- **Signing in.** After you add a server and when you choose to sign in, the app says so. What a server shows without an account works.
- **Pages with a passcode.** Their form sends the window to the server's API, and the app stops that.
- **The visual editor.** The policy of the interface stops its frame.
- **Several accounts on one server.** An address is in the list once.
- **A button for the server's sidebar in the strip.** Use the one in the web interface.
- **Links that open a new tab on the same server.** Nothing happens when you click them.
- **Links to other sites from a touch screen.** Only a mouse and the keyboard count as a click.
- **Full screen inside an uploaded page or document.** Use the reader's own button.
- **An installer, updates and a built-in server.**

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

`test:electron` starts the app several times and opens a real window each time. It takes up to a minute. Its servers have only an API, and it fails when the app asks one for anything else. A hostile page tries to get out, as an upload in the reader and as if it were the interface itself. Then the test adds servers, switches between them, removes one, ends the processes of pages and starts the app again. On Linux without a screen, put `xvfb-run -a` in front. One test there needs Openbox, a window manager.
