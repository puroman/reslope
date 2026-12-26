import { dirname } from "node:path";
import { readAccess, readKept, runningFile, type Running } from "./access";

const closed = "Reslope is not open. Open it and try again.", ended = "This agent is no longer connected to Reslope. Connect it again in the app's settings.";

/** Only a process that is gone for sure counts. A sandbox can forbid the question. */
function isGone(pid: number) {
  try { process.kill(pid, 0); } catch (error) { return (error as NodeJS.ErrnoException).code === "ESRCH"; }
  return false;
}

/**
 * Sends the requests of one agent to the library on this computer. `path` is the file of its access.
 * Both files are read for each request, so that a restart of the library and the end of the access count at once.
 * The library's name also leads to ::1, where another program could answer and get the token, so the request goes to 127.0.0.1 and never anywhere else.
 */
export function createBridge<Answer extends { status: number }>(path: string, send: (address: string, init: RequestInit) => Promise<Answer>) {
  const running = runningFile(dirname(dirname(path)));
  return async (init: RequestInit = {}) => {
    const access = await readAccess(path);
    if (!access) throw new Error(ended);
    const now = await readKept<Running>(running, { address: "string", pid: "number" });
    // After a crash the file is still there, and another program can have the port.
    if (!now || isGone(now.pid)) throw new Error(closed);
    const { host, port, origin } = new URL(now.address), headers = new Headers(init.headers);
    for (const [name, value] of Object.entries({ host, origin, authorization: "Bearer " + access.token })) headers.set(name, value);
    const answer = await send(`http://127.0.0.1:${port}/mcp`, { ...init, headers, redirect: "error" }).catch(error => {
      throw ["ConnectionRefused", "ECONNREFUSED"].includes(error?.code) ? new Error(closed) : error;
    });
    if (answer.status === 401) throw new Error(ended);
    return answer;
  };
}
