import { MAX_FOLDERS, type FolderState } from "@reslope/contracts/folders";
import { FolderError, reconcile, requiredName } from "./catalog/filing";
import { joinTransaction } from "./db";
import { insertFolder, listFolders, listFolderAssignments, renameFolder, setFolderAssignment } from "./db-folders";
import { getSiteBySlug } from "./db-sites";
import { createId } from "./metadata-model";
import { assertFoldersNotShared } from "./sharing/scopes";
import type { Site } from "./types";

export { FolderError };
export type ImportReport = Awaited<ReturnType<typeof reconcile>>;

export async function getFolderState(user: string): Promise<FolderState> {
  const [rows, links] = await Promise.all([listFolders(user), listFolderAssignments(user)]);
  const folders = rows.map(({ id, name, createdAt }) => ({ id, name, createdAt }));
  return { folders, assign: Object.fromEntries(links.map(link => [link.slug, link.folderId])) };
}

function requireFolder(found: boolean) {
  if (!found) throw new FolderError("Folder not found", 404);
}

export async function createUserFolder(userId: string, title: string, createdAt = Date.now()) {
  const name = requiredName(title);
  const folder = { id: createId("fld"), name, createdAt };
  if (await insertFolder({ userId, ...folder }, MAX_FOLDERS)) return folder;
  throw new FolderError(`At most ${MAX_FOLDERS} folders`);
}

export async function renameUserFolder(user: string, id: string, name: string, time = Date.now()) {
  requireFolder(await renameFolder(id, user, requiredName(name), time));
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
    async create(name, limit) {
      const id = createId("fld");
      return await save(() => insertFolder({ name, id, userId, createdAt }, limit)) ? id : null;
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
