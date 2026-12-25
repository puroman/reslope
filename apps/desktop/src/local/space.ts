import { lstat, readdir, statfs } from "node:fs/promises";
import { join } from "node:path";

/** A file that goes away meanwhile does not count. With one that cannot be read, nobody knows the sum. */
const unlessGone = (error: NodeJS.ErrnoException) => {
  if (error.code !== "ENOENT") throw error;
  return null;
};
async function usedBy(folder: string): Promise<number> {
  let used = 0;
  // One after the other, because a library can have very many files, and the app has other files to write meanwhile.
  for (const entry of await readdir(folder, { withFileTypes: true }).catch(unlessGone) ?? []) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) used += await usedBy(path);
    else if (entry.isFile()) used += ((await lstat(path).catch(unlessGone))?.blocks ?? 0) * 512;
  }
  return used;
}

/** What the files in a folder take on the disk, and what is free there, in bytes. A number that the system does not tell is missing. */
export async function spaceOf(folder: string) {
  const [used, free] = await Promise.all([usedBy(folder).catch(() => undefined), statfs(folder).then(disk => disk.bavail * disk.bsize, () => undefined)]);
  return { used, free };
}
