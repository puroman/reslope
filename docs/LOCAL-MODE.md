# Local mode

Local mode runs Reslope for one person on their own computer. It is made for authors of a desktop app that starts the server itself. To serve other people, [install a server](../SELFHOST.md).

One process answers for the API and the web app on one port of `127.0.0.1`. There is one owner and no sign-in provider. PostgreSQL is still required, and the app has to supply it.

## Start it

Build once with `bun run build:archive && bun run build`. Then start `bun scripts/local-server.mjs` from the root of the repository, with a pipe on file descriptor 3:

```js
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const server = spawn("bun", ["scripts/local-server.mjs"], {
  env: { PATH: process.env.PATH, RESLOPE_DATABASE_URL: databaseUrl, RESLOPE_DATA_DIR: "/path/to/library" },
  stdio: ["ignore", "inherit", "inherit", "pipe"],
});
createInterface({ input: server.stdio[3] }).once("line", async line => {
  const { url, proof } = JSON.parse(line);
  await partition.fetch(url + "/api/v1/auth/local-session", {
    method: "POST", credentials: "include", redirect: "error",
    headers: { authorization: "Bearer " + proof },
  });
  // The window's cookie store now holds the session. Load `url`.
});
```

`partition` is the session of the window, as in [app sign-in](APP-SIGN-IN.md#3-open-the-session). The line arrives when the server is ready. If the server cannot start, it writes the reason to standard error and exits with code 1.

| Setting | Meaning |
| --- | --- |
| `RESLOPE_DATABASE_URL` | Required. The library's own PostgreSQL database. It may hold no other account. |
| `RESLOPE_DATA_DIR` | Required. Absolute path of the directory for files. If it does not exist, it is created for this user only. |
| `RESLOPE_PUBLIC_URL` | Optional. `http://127.0.0.1:PORT` or `http://NAME.localhost:PORT`. Without it, the server takes a free port. |

Keep the same address between starts, because browsers store settings per address. A name of its own, such as `http://r7k2.localhost:4777`, also keeps the session cookie away from other servers on `127.0.0.1`.

Local mode is a separate entry and not a setting, so that a wrong setting can never open a hosted server.

## The proof

- The server makes a new proof at every start and writes it only to the pipe. It is not in the arguments, the environment, a file or the log. The server closes the pipe before it starts any other program.
- It works once. Requests with an `Origin` header are refused, so a page can never use it.
- Every start ends the sessions of the previous one, once it has the port. Personal tokens keep working.
- The server checks that descriptor 3 is a pipe, but cannot tell who holds the other end. The app must open a pipe of its own.
- If the window loses its session, restart the server. There is no other way in.

## What it refuses

- **To start** with sign-in providers, an operator token, administrators, email or guest rules, S3, a base path, a public address that is not loopback, or a create policy other than `login`. The message names each setting.
- **To start** on a database with any account other than the owner, such as one copied from a hosted server. Sessions and tokens of those accounts would still work. The database stays exactly as it was.
- **To start** if the owner's account is disabled in the database, or without the pipe.
- **Requests** whose `Host` is not the exact name and port, with `400`.
- **To create an artifact** without the owner's session or a token the owner made.

Policies saved in the database by a hosted server are ignored.

## What the web app shows

- The account menu has no **Sign out** or **Switch account**. Quitting the app ends the session.
- Without a session, every page says to open the library from the app.
- Connecting a program through the browser is not available. Requests to start a device sign-in, register an OAuth client or get an OAuth token are answered with `404`. Create a personal token under **Account** instead.

## Not there yet

- A check of the database's version before it is opened
- A lock against two servers on one library. Start only one. A second one on another port ends the session of the first.
- A time limit on shutdown that fits a desktop app. The server waits up to 30 seconds for work in progress.
- Tests of upgrades from the data of an earlier release
