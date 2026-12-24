# Reslope desktop app

A window that shows a Reslope server's own web interface, built on Electron. This is the shell only. You start it from the source and give it the address of a server.

From the repository root, with Bun 1.5:

```sh
bun install
bun run --cwd apps/desktop dev -- --server https://artifacts.example.com
```

The first start downloads Electron. A server on this computer works too, for example `--server http://127.0.0.1:4310`. Without `--server`, the window says that no server is set.

## What the window allows and refuses

A server shows pages that other people uploaded, and [we assume that the uploader is hostile](../../SECURITY.md#threat-model). A browser has rules that keep such a page away from other programs on your computer. Electron leaves most of them to the app, so the shell adds its own. They matter most when the server itself runs on this computer.

| | Allowed | Refused |
| --- | --- | --- |
| **Requests** of any page in the window | The server's own address, and `https:` and `wss:` to names on the internet | IP addresses, `localhost`, names of a local network, other ports on the server's computer, and plain `http:` |
| **Leaving the server** | Pages of the server. An uploaded page may embed a page from another site, such as a video | New windows, and any other address in the window or in the reader |
| **Links to other sites** | Open in the system browser, one for each click, Enter or Space | Links that a page opens by itself, links to local addresses or to the server's own computer, and links with a user name or password in them |
| **Permissions** | Copying to the clipboard and full screen, for the server's own pages, because “Copy link” and the reader's full screen need them | Everything else, and everything for uploaded pages: notifications, location, camera, microphone, reading the clipboard, devices |

Pages run in Chromium's sandbox and have no access to Node.js or to the app. The app adds nothing to them.

Each connection has a browser session of its own, named by the connection's id. Cookies and storage of two servers, or of two accounts on one server, never mix. The sessions live in memory for now and end with the app.

The rules are in [`src/rules.ts`](src/rules.ts), and [`src/guard.ts`](src/guard.ts) applies them to a window.

## What is not there yet

- **Signing in through another site,** such as Google. The window does not leave the server, so the sign-in page does not open. What a server shows without an account works.
- **A list of servers, accounts and settings.** One start shows one server.
- **Links that open a new tab on the same server.** Nothing happens when you click them.
- **Links to other sites from a touch screen.** Only a mouse and the keyboard count as a click.
- **Full screen inside an uploaded page or document.** Use the reader's own button.
- **An installer, updates and a built-in server.**

## Known limits

An uploaded page chooses where its links go, and Electron advises against opening addresses from untrusted pages in the system browser. Before the shell opens one, it checks only that the address is `http:` or `https:`, has no user name or password and has a public host name other than the server's, and that you pressed a mouse button, Enter or Space within the last second. One press opens one address. The shell does not check the site itself, and it does not ask first.

A page can still use WebRTC to open a bare connection to a port on this computer. In our trial such a connection arrived, and no data came back. The settings we tried did not stop it.

## Checks

```sh
bun run --cwd apps/desktop typecheck
bun run --cwd apps/desktop test
bun run --cwd apps/desktop test:electron
```

`test:electron` opens a real window for a few seconds. A hostile page in it tries to get out, in the window and in a frame like the reader's. On Linux without a screen, put `xvfb-run -a` in front.
