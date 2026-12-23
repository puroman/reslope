import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { unzipSync } from "fflate";
import { safeRelativePath } from "./archive.js";
import { t } from "./i18n.js";

/** Ties a local folder to one remote artifact. Hidden files are never uploaded, so the link stays local. */
export const LINK_FILE = ".reslope.json";
export interface Link { base: string; slug: string; versionId: string; kind?: string }

export async function readLink(dir: string): Promise<Link | undefined> {
  let text: string;
  try { text = await readFile(path.join(dir, LINK_FILE), "utf8"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw error; }
  const link = JSON.parse(text) as Partial<Link>;
  if (typeof link.base !== "string" || typeof link.slug !== "string" || typeof link.versionId !== "string")
    throw new Error(t("{file} is not a valid link file", { file: path.join(dir, LINK_FILE) }));
  return link as Link;
}

export const writeLink = (dir: string, link: Link) =>
  writeFile(path.join(dir, LINK_FILE), JSON.stringify(link, null, 2) + "\n");

/** Files a push sends: the folder itself, or its only file for a document artifact. */
export async function pushTarget(dir: string, kind?: string) {
  if (kind !== "document") return dir;
  const files = (await readdir(dir, { withFileTypes: true })).filter(entry => entry.isFile() && !entry.name.startsWith("."));
  if (files.length !== 1) throw new Error(t("A document artifact needs exactly one file in {dir}", { dir }));
  return path.join(dir, files[0].name);
}

/** Unpacks an export into a new or empty folder. */
export async function unpack(zip: Uint8Array, dir: string) {
  await mkdir(dir, { recursive: true });
  if ((await readdir(dir)).length) throw new Error(t("{dir} is not empty: choose a new folder", { dir }));
  const entries = unzipSync(zip);
  for (const [name, bytes] of Object.entries(entries)) {
    if (name.endsWith("/")) continue;
    const file = path.join(dir, safeRelativePath(name.replaceAll("\\", "/"), true));
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, bytes, { flag: "wx" });
  }
  return Object.keys(entries).filter(name => !name.endsWith("/")).length;
}
