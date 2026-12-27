import { once } from "node:events";
import type { WebContents } from "electron";

/** Ends the process of a page, also of one that hangs, and comes back when it is gone. */
export async function endPage(contents: WebContents) {
  // 0 if there is none any more. A signal to 0 would end the app itself, and all that it has started.
  const pid = contents.getOSProcessId();
  if (!pid) return;
  const ended = once(contents, "render-process-gone");
  // Not a forced crash, because on Linux the process can take many seconds to end after one.
  try { process.kill(pid, "SIGKILL"); } catch { /* It has just ended by itself. */ }
  await ended;
}
