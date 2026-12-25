import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { ConnectionStore } from "@reslope/connections";

/** A file that was cut off or written by something else. A list from a newer version of the app is not damaged. */
function damaged(json: string) {
  try {
    const data = JSON.parse(json);
    return !(Array.isArray(data?.connections) || data?.version > 1);
  } catch { return true; }
}

/** Replaces a file in one step, so that a crash never leaves half of it. Only this user can read it. */
export async function replaceFile(path: string, content: string | Buffer) {
  await mkdir(dirname(path), { recursive: true });
  const next = path + ".next";
  try {
    await writeFile(next, content, { mode: 0o600 });
    await rename(next, path);
  } catch (error) {
    await rm(next, { force: true });
    throw error;
  }
}

/** The file was `damaged` and is set aside, or the last change is `unsaved`. */
export type ListFault = "damaged" | "unsaved";

/** Keeps the list of servers in one file. It holds addresses and names, and no secrets. `fault` is over with the next change that is saved. */
export function fileStore(path: string): ConnectionStore & { fault(): ListFault | undefined } {
  let fault: ListFault | undefined;
  return {
    fault: () => fault,
    async read() {
      let json: string;
      try { json = await readFile(path, "utf8"); } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
      if (!damaged(json)) return json;
      // The next change would write over it.
      await rename(path, `${path}.damaged-${randomUUID()}`);
      fault = "damaged";
      return null;
    },
    async write(json) {
      try {
        await replaceFile(path, json);
        fault = undefined;
      } catch (error) {
        fault = "unsaved";
        throw error;
      }
    },
  };
}
