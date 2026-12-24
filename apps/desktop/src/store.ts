import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { ConnectionStore } from "@reslope/connections";

/** A file that was cut off or written by something else. A list from a newer version of the app is not damaged. */
function damaged(json: string) {
  try {
    const data = JSON.parse(json);
    return !(Array.isArray(data?.connections) || data?.version > 1);
  } catch { return true; }
}

/** Keeps the list of servers in one file. It holds addresses and names, and no secrets. */
export function fileStore(path: string): ConnectionStore {
  return {
    async read() {
      let json: string;
      try { json = await readFile(path, "utf8"); } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
      if (!damaged(json)) return json;
      // The next change would write over it.
      await rename(path, `${path}.damaged-${randomUUID()}`);
      return null;
    },
    // A rename replaces the file in one step, so a crash never leaves half a list.
    async write(json) {
      await mkdir(dirname(path), { recursive: true });
      const next = path + ".next";
      await writeFile(next, json, { mode: 0o600 });
      await rename(next, path);
    },
  };
}
