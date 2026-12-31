import { MAX_FOLDERS, normalizeFolderName, type Folder, type FolderState } from "@reslope/contracts/folders";

export class FolderError extends Error {
  readonly name = "FolderError";
  constructor(message: string, readonly statusCode = 400) { super(message); }
}

export function requiredName(input: unknown) {
  const name = typeof input === "string" && normalizeFolderName(input);
  if (!name) throw new FolderError("A folder name cannot be empty");
  return name;
}

export function move({ slug, folderId }: { slug?: unknown; folderId?: unknown }) {
  if (!slug || typeof slug !== "string") throw new FolderError("slug is required");
  if (typeof folderId !== "string" && folderId !== null) throw new FolderError("folderId must be a folder id or null");
  return { slug, folderId };
}

type ImportTarget = {
  create(name: string, limit: number, tags: string[]): Promise<string | null>;
  filed(): Promise<Set<string>>;
  file(slug: string, folder: string): Promise<boolean>;
};

export async function reconcile(local: FolderState, saved: Folder[], target: ImportTarget) {
  const names = new Map(saved.map(({ name, id }) => [name.toLowerCase(), id]));
  const destinations = new Map<string, string>();
  let foldersCreated = 0, foldersMatched = 0, sitesFiled = 0;
  for (const item of local.folders) {
    const title = normalizeFolderName(item.name);
    if (!title) continue;
    const key = title.toLowerCase();
    const existing = names.get(key);
    const destination = existing || await target.create(title, MAX_FOLDERS, item.tags ?? []);
    if (!destination) continue;
    if (existing) foldersMatched++;
    else foldersCreated++;
    names.set(key, destination);
    destinations.set(item.id, destination);
  }
  const filed = await target.filed();
  const batch = Object.entries(local.assign).slice(0, 500);
  for (const [slug, id] of batch) {
    const folder = destinations.get(id);
    if (folder && !filed.has(slug) && await target.file(slug, folder)) sitesFiled++;
  }
  return { foldersCreated, foldersMatched, sitesFiled, sitesSkipped: batch.length - sitesFiled };
}
