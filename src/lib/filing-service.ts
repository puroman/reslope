import { MAX_FOLDERS, type FolderState } from "@reslope/contracts/folders";
import { FolderError, reconcile, requiredName } from "./catalog/filing";
import { rbacTransaction } from "./db";
import { insertFolder, listFolders, listFolderAssignments, renameFolder, setFolderAssignment } from "./db-folders";
import { getSiteBySlug, listSitesByOwner, listSitesForCollaborator } from "./db-sites";
import { createId } from "./metadata-model";
import { assertFoldersNotShared } from "./sharing/scopes";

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
  return rbacTransaction(async query => {
    await assertFoldersNotShared(query, user, { folderId });
    const keys = [user, folderId];
    await query("DELETE FROM folder_assignments WHERE user_id=$1 AND folder_id=$2", keys);
    requireFolder((await query("DELETE FROM folders WHERE user_id=$1 AND id=$2 RETURNING id", keys)).length > 0);
  });
}

async function inventory(user: string) {
  const groups = await Promise.all([listSitesByOwner(user), listSitesForCollaborator(user)]);
  return new Set(groups.flat().map(item => item.slug));
}

export function assignUserSite(user: string, slug: string, folderId: string | null, time = Date.now()) {
  return rbacTransaction(async query => {
    const item = await getSiteBySlug(slug);
    if (!item || item.deletedAt || !(await inventory(user)).has(slug)) throw new FolderError("site not found", 404);
    await assertFoldersNotShared(query, user, { siteId: item.id, folderId });
    requireFolder(await setFolderAssignment(user, item.id, folderId || null, time));
  });
}

export async function importFolderState(userId: string, local: FolderState, createdAt = Date.now()) {
  const report = await reconcile(local, await listFolders(userId), {
    async create(name, limit) {
      const id = createId("fld");
      return await insertFolder({ name, id, userId, createdAt }, limit) ? id : null;
    },
    async available() {
      const slugs = await inventory(userId);
      for (const link of await listFolderAssignments(userId)) slugs.delete(link.slug);
      return slugs;
    },
    async file(slug, folder) {
      const item = await getSiteBySlug(slug);
      if (!item || item.deletedAt) return false;
      return rbacTransaction(async query => {
        const [active] = await query("SELECT id FROM sharing_scopes WHERE enabled=1 AND folder_id=$1 AND owner_id=$2", [folder, userId]);
        return !active && setFolderAssignment(userId, item.id, folder, createdAt);
      });
    },
  });
  return { state: await getFolderState(userId), report };
}
