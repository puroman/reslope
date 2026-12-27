import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { quietElectron } from "./quiet-electron.mts";

/** Starts the built app with a library from `parts`. All that it writes is in `profile`, which needs a short path for the sockets. */
export const openApp = (profile: string, parts: string, ...more: string[]) => openProgram(quietElectron(), profile, [join(import.meta.dirname, "../test/app.mjs"), "--local-parts=" + parts, ...more]);

/** The same for a packed app, which starts through test/app.mjs too. */
export function openProgram(program: string, profile: string, values: string[] = [], env = {}) {
  // A packed app encrypts its cookies, and the keychain of the person at this computer is never used.
  const child = spawn(program, [...values, "--user-data-dir=" + profile, process.platform === "darwin" ? "--use-mock-keychain" : "--password-store=basic"],
    { stdio: ["inherit", "inherit", "inherit", "ipc"], env: { ...process.env, TMPDIR: profile, XDG_RUNTIME_DIR: profile, ...env } });
  let asked = 0;
  /** What the app would have shown outside its window. */
  const shown: string[] = [], faults: string[] = [];
  child.on("message", (message: { shown?: string; fault?: string }) => {
    if (message.shown) shown.push(message.shown);
    if (message.fault) faults.push(message.fault);
  });
  /** Runs one of the actions in test/app.mjs. */
  function ask<T = unknown>(...values: unknown[]) {
    const id = ++asked, answer = new Promise<T>((done, failed) => {
      const hear = (message: { id?: number; result?: unknown; error?: string }) => {
        if (message.id !== id) return;
        child.off("message", hear);
        if (message.error) failed(new Error(message.error));
        else done(message.result as T);
      };
      child.on("message", hear);
    });
    child.send([id, ...values]);
    return answer;
  }
  return Object.assign(child, { gone: once(child, "exit"), ask, shown, faults });
}
export type App = ReturnType<typeof openApp>;
