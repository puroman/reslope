/** The app, as far as the keeper sees it: it starts the keeper as the main process will, and says what it hears. app.mjs <keeper> [its arguments...] */
import { spawn } from "node:child_process";

const [, , keeper, ...values] = process.argv, say = text => process.stdout.write(text + "\n");
// The fourth is something else that the app has open. Nobody may keep it.
const child = spawn(keeper, values, { env: { PATH: "/usr/bin:/bin" }, stdio: ["pipe", "pipe", "inherit", "pipe"] });
say("keeper " + child.pid);
child.stdin.on("error", () => {});
child.stdout.on("data", text => say(String(text).trim()));
child.stdio[3].on("error", () => {}).on("close", () => say("dropped")).resume();
child.on("exit", (code, signal) => { say("ended " + (code ?? signal)); process.exit(); });
process.on("SIGTERM", () => child.stdin.end());
