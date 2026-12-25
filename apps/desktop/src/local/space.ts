import { lstat, readdir, statfs } from "node:fs/promises";
import { join } from "node:path";

/** What the files in a folder take on the disk, and what is free there, in bytes. A file that goes away meanwhile does not count. */
export async function spaceOf(folder: string) {
  const files = await readdir(folder, { recursive: true, withFileTypes: true }).catch(() => []);
  let used = 0;
  for (const file of files) if (file.isFile()) used += (await lstat(join(file.parentPath, file.name)).catch(() => null))?.blocks ?? 0;
  const disk = await statfs(folder).catch(() => null);
  return { used: used * 512, free: disk ? disk.bavail * disk.bsize : 0 };
}
