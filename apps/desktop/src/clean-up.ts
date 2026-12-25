import { readFile, rm } from "node:fs/promises";
import { replaceFile } from "./store";

/** What still has to end: only the sign-in of a connection, or everything about it. */
export type Ending = "sign-out" | "remove";

/**
 * The connections that a person signed out or removed, until that is done, so that the next start can finish it. The file holds only their ids, and
 * exists only while there are some. If it cannot be written, the app still ends everything in this run. If it is damaged, a connection stays as it was.
 */
export async function createCleanUp(path: string) {
  const left = new Map<string, Ending>();
  try {
    for (const [id, ending] of JSON.parse(await readFile(path, "utf8"))) if (ending === "sign-out" || ending === "remove") left.set(String(id), ending);
  } catch { /* There is none, or it is damaged. */ }

  let saved: Promise<unknown> = Promise.resolve();
  const save = () => saved = saved.then(() => left.size ? replaceFile(path, JSON.stringify([...left])) : rm(path, { force: true })).catch(() => {});

  return {
    left: () => [...left],
    has: (id: string) => left.has(id),
    /** Call it before the server is asked. */
    async add(id: string, ending: Ending) {
      if (left.get(id) !== "remove") left.set(id, ending);
      await save();
    },
    /** A removal that began meanwhile stays. */
    async done(id: string, ending: Ending) {
      if (left.get(id) === ending) left.delete(id);
      await save();
    },
  };
}
