import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { ConnectionStore } from "@reslope/connections";

/** Keeps the list of servers in one file. It holds addresses and names, and no secrets. */
export function fileStore(path: string): ConnectionStore {
  return {
    async read() {
      try { return await readFile(path, "utf8"); } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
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
