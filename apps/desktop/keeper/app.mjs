/** The app, as far as the keeper sees it: it starts the keeper as the main process will, and says what it hears. app.mjs <folder for sockets> <keeper> [its arguments...] */
import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const [, , folder, keeper, ...values] = process.argv, say = text => process.stdout.write(text + "\n");
// New at each start: a number that PostgreSQL has left beside an older socket can belong to another program by now.
const socket = mkdtempSync(join(folder, "s"));
/** Only after "ready". Before, one of them can belong to an app that has the library open. */
const removeOlder = () => { for (const name of readdirSync(folder)) if (join(folder, name) !== socket) rmSync(join(folder, name), { recursive: true, force: true }); };
// The fourth is something else that the app has open. Nobody may keep it.
const child = spawn(keeper, [...values, "-k", socket], { env: { PATH: "/usr/bin:/bin" }, stdio: ["pipe", "pipe", "inherit", "pipe"] });
say("keeper " + child.pid);
child.stdin.on("error", () => {});
child.stdout.on("data", text => { if (String(text).startsWith("ready")) removeOlder(); say(String(text).trim()); });
child.stdio[3].on("error", () => {}).on("close", () => say("dropped")).resume();
child.on("exit", (code, signal) => { say("ended " + (code ?? signal)); process.exit(); });
process.on("SIGTERM", () => child.stdin.end());
