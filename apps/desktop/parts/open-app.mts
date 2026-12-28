import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { quietElectron } from "./quiet-electron.mts";

/** What an app does that does not end, for the logs of test/mac/run.sh. */
function look(app: number, logs: string) {
  const keep = (name: string, program: string, ...values: string[]) => execFile(program, values, { maxBuffer: 64e6 }, (error, out) => writeFileSync(join(logs, `hang-${app}-${name}.txt`), out || String(error)));
  execFile("/usr/bin/pgrep", ["-P", String(app)], (_, found) => {
    const all = [String(app), ...found.split("\n").filter(Boolean)];
    keep("processes", "/bin/ps", "-o", "pid,ppid,stat,etime,command", "-p", all.join());
    keep("files", "/usr/sbin/lsof", "-nP", "-p", String(app));
    for (const id of all) keep("sample-" + id, "/usr/bin/sample", id, "1", "-mayDie", "-file", "/dev/stdout");
  });
}

/** Starts the built app with a library from `parts`. All that it writes is in `profile`, which needs a short path for the sockets. */
export const openApp = (profile: string, parts: string, ...more: string[]) => openProgram(quietElectron(), profile, [join(import.meta.dirname, "../test/app.mjs"), "--local-parts=" + parts, ...more]);

/** The same for a packed app, which starts through test/app.mjs too. */
export function openProgram(program: string, profile: string, values: string[] = [], env = {}) {
  // A packed app encrypts its cookies, and the keychain of the person at this computer is never used.
  const child = spawn(program, [...values, "--user-data-dir=" + profile, process.platform === "darwin" ? "--use-mock-keychain" : "--password-store=basic"],
    { stdio: ["inherit", "inherit", "inherit", "ipc"], env: { ...process.env, TMPDIR: profile, XDG_RUNTIME_DIR: profile, ...env } });
  const logs = process.env.RESLOPE_RUN_LOGS, end = child.kill.bind(child);
  if (logs) child.kill = signal => {
    const late = signal !== "SIGKILL" && setTimeout(() => look(child.pid!, logs), 5000);
    if (late) child.once("exit", () => clearTimeout(late));
    return end(signal);
  };
  let asked = 0;
  /** What the app would have shown outside its window, and opened in the browser. */
  const shown: string[] = [], opened: string[] = [], faults: string[] = [];
  child.on("message", (message: { shown?: string; opened?: string; fault?: string }) => {
    if (message.shown) shown.push(message.shown);
    if (message.opened) opened.push(message.opened);
    if (message.fault) faults.push(message.fault);
  });
  /** Runs one of the actions in test/app.mjs. */
  function ask<T = unknown>(...values: unknown[]) {
    const id = ++asked, answer = new Promise<T>((done, failed) => {
      const hear = (message: { id?: number; result?: unknown; error?: string }) => {
        if (message.id !== id) return;
        child.off("message", hear);
        if (message.error) failed(new Error(`${message.error} It was asked: ${values.map(String).join(" ").slice(0, 300)}`));
        else done(message.result as T);
      };
      child.on("message", hear);
    });
    child.send([id, ...values]);
    return answer;
  }
  return Object.assign(child, { gone: once(child, "exit"), ask, shown, opened, faults });
}
export type App = ReturnType<typeof openApp>;
