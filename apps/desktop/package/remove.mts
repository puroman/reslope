/** Deletes what a test has made, and waits for the programs that it started to let go of it. */
import { rm } from "node:fs/promises";
import { setTimeout as pause } from "node:timers/promises";

// Windows deletes no file that a program still has open, also shortly after the program has ended. Bun takes maxRetries and does not try again.
const busy = new Set(["EBUSY", "EPERM", "EACCES", "ENOTEMPTY"]);
export async function remove(path: string, wait = 30_000) {
  for (const end = Date.now() + wait; ; await pause(200)) {
    try { return await rm(path, { recursive: true, force: true }); } catch (error) {
      if (!busy.has((error as NodeJS.ErrnoException).code ?? "") || Date.now() > end) throw error;
    }
  }
}
