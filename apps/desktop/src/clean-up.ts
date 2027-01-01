import { randomUUID } from "node:crypto";
import { readdir, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { partition } from "./rules";
import { replaceFile } from "./store";

/** What still has to end: a sign-in that did not work out, the sign-in of a person who signed out, or everything about a connection. A later one covers those before it. */
const endings = ["undo", "sign-out", "remove"] as const;
export type Ending = typeof endings[number];

/**
 * What has to end for a connection, until that is done, so that the next start can finish it. A sign-out stays until the next sign-in, because the app
 * says so meanwhile. The file holds only ids, and exists only while there are some. If it cannot be written, the app still ends everything in this run.
 * If it is damaged, a connection stays as it was.
 */
export async function createCleanUp(path: string) {
  const left = new Map<string, Ending>();
  let writable = true;
  const text = await readFile(path, "utf8").catch(error => {
    writable = error.code === "ENOENT";
    return undefined;
  });
  if (text !== undefined) {
    try {
      const rows = JSON.parse(text);
      if (!Array.isArray(rows) || !rows.every(row => Array.isArray(row) && row.length === 2 &&
        typeof row[0] === "string" && endings.includes(row[1]))) throw new Error("Unknown clean-up list");
      for (const [id, ending] of rows) left.set(id, ending);
    } catch {
      // Never replace the only copy, even if setting it aside fails.
      await rename(path, `${path}.damaged-${randomUUID()}`).catch(() => { writable = false; });
    }
  }

  let saved: Promise<unknown> = Promise.resolve();
  const save = () => !writable ? undefined : saved = saved.then(() => left.size ? replaceFile(path, JSON.stringify([...left])) : rm(path, { force: true })).catch(() => {});

  return {
    left: () => [...left],
    get: (id: string) => left.get(id),
    /** Call it before the server is asked. */
    async add(id: string, ending: Ending) {
      const before = left.get(id);
      if (!before || endings.indexOf(ending) > endings.indexOf(before)) left.set(id, ending);
      await save();
    },
    /** Any other ending that began meanwhile stays. */
    async done(id: string, ...done: Ending[]) {
      const now = left.get(id);
      if (now && done.includes(now)) left.delete(id);
      await save();
    },
  };
}

/** Deletes what the interface has stored for people who signed out. Chromium keeps the text in its files long after a clearing, and a clearing can fail. Only before their sessions open. */
export async function removeWork(data: string, ids: string[]) {
  for (const id of ids) for (const part of ["Local Storage", "Session Storage"]) {
    // Electron writes the names in small letters.
    await rm(join(data, "Partitions", partition({ id }, false).toLowerCase(), part), { recursive: true, force: true }).catch(() => {});
  }
}

/** Deletes the folders of browser sessions whose server has left the list. Chromium writes in them until the app quits, and what stays there names the server. */
export async function removeLeftFolders(data: string, kept: string[]) {
  const all = join(data, "Partitions"), name = (id: string) => partition({ id }, false);
  // Electron writes the names in small letters.
  const stay = new Set(kept.map(id => name(id).toLowerCase()));
  for (const folder of await readdir(all).catch(() => [])) {
    if (folder.startsWith(name("")) && !stay.has(folder.toLowerCase())) await rm(join(all, folder), { recursive: true, force: true }).catch(() => {});
  }
}
