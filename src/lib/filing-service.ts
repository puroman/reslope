import { MAX_FOLDERS, type Folder, type FolderState } from "@reslope/contracts/folders";
import { MAX_TAGS_PER_SITE, normalizeTag } from "@reslope/contracts/tag-format";
import { FolderError, reconcile, requiredName } from "./catalog/filing";
import { joinTransaction } from "./db";
import { insertFolder, listFolders, listFolderAssignments, listFolderTags, setFolderAssignment, setFolderTags, touchFolder } from "./db-folders";
import { getSiteBySlug } from "./db-sites";
import { createId } from "./metadata-model";
import { assertFoldersNotShared } from "./sharing/scopes";
import { normalizeTags } from "./tags";
import type { Site } from "./types";

export { FolderError };
export type ImportReport = Awaited<ReturnType<typeof reconcile>>;

/** With tags, only the folders that have all of them, and what is in those. */
export async function getFolderState(user: string, tags: readonly string[] = []): Promise<FolderState> {
  const wanted = normalizeTags(tags, "folder");
  const [rows, links] = await Promise.all([listFolders(user), listFolderAssignments(user)]);
  const folders = rows.filter(row => wanted.every(tag => row.tags.includes(tag))).map(({ id, name, createdAt, tags }) => ({ id, name, createdAt, tags }));
  const shown = new Set(folders.map(({ id }) => id));
  return { folders, assign: Object.fromEntries(links.flatMap(link => shown.has(link.folderId) ? [[link.slug, link.folderId]] : [])) };
}

function requireFolder(found: boolean) {
  if (!found) throw new FolderError("Folder not found", 404);
}

export async function createUserFolder(userId: string, title: string, createdAt = Date.now()) {
  const name = requiredName(title);
  const folder = { id: createId("fld"), name, createdAt, tags: [] };
  if (await insertFolder({ userId, ...folder }, MAX_FOLDERS)) return folder;
  throw new FolderError(`At most ${MAX_FOLDERS} folders`);
}

/** Changes the name, the tags or both, all or nothing. The tags replace the ones it has. */
export async function updateUserFolder(user: string, id: string, change: { name?: string; tags?: readonly string[] }, time = Date.now()): Promise<Folder> {
  const title = change.name === undefined ? undefined : requiredName(change.name);
  const next = change.tags && normalizeTags(change.tags, "folder");
  return joinTransaction(async () => {
    const folder = await touchFolder(id, user, title, time);
    if (!folder) throw new FolderError("Folder not found", 404);
    if (next) await setFolderTags(id, next, time);
    return { id, name: folder.name, createdAt: folder.createdAt, tags: await listFolderTags(id) };
  });
}

export function deleteUserFolder(user: string, folderId: string) {
  return joinTransaction(async query => {
    await assertFoldersNotShared(query, user, { folderId });
    const keys = [user, folderId];
    await query("DELETE FROM folder_assignments WHERE user_id=$1 AND folder_id=$2", keys);
    requireFolder((await query("DELETE FROM folders WHERE user_id=$1 AND id=$2 RETURNING id", keys)).length > 0);
  });
}

type Readable = (site: Site) => Promise<boolean>;
/** People may file what they can open. Without `readable`, that is only what they own. */
async function fileable(user: string, slug: string, readable?: Readable) {
  const item = await getSiteBySlug(slug);
  if (!item || item.deletedAt) return null;
  return (readable ? await readable(item) : item.ownerId === user) ? item : null;
}

export function assignUserSite(user: string, slug: string, folderId: string | null, readable?: Readable) {
  return joinTransaction(async query => {
    const item = await fileable(user, slug, readable);
    if (!item) throw new FolderError("site not found", 404);
    await assertFoldersNotShared(query, user, { siteId: item.id, folderId });
    requireFolder(await setFolderAssignment(user, item.id, folderId || null));
  });
}

/** Saves each folder and each filing on its own through `save`, so that a long list never holds up other changes. */
export async function importFolderState(userId: string, local: FolderState, readable?: Readable, save: typeof joinTransaction = joinTransaction) {
  const createdAt = Date.now();
  const report = await reconcile(local, await listFolders(userId), {
    async create(name, limit, tags) {
      const id = createId("fld"), usable = [...new Set(tags.flatMap(tag => normalizeTag(tag) ?? []))].slice(0, MAX_TAGS_PER_SITE);
      return await save(async () => {
        if (!await insertFolder({ name, id, userId, createdAt }, limit)) return false;
        await setFolderTags(id, usable, createdAt);
        return true;
      }) ? id : null;
    },
    filed: async () => new Set((await listFolderAssignments(userId)).map(link => link.slug)),
    async file(slug, folder) {
      const item = await fileable(userId, slug, readable);
      return item !== null && save(async query => {
        const [active] = await query("SELECT id FROM sharing_scopes WHERE enabled=1 AND folder_id=$1 AND owner_id=$2", [folder, userId]);
        return !active && setFolderAssignment(userId, item.id, folder, createdAt);
      });
    },
  });
  return { state: await getFolderState(userId), report };
}
