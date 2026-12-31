import { joinTransaction, rbacQuery } from "@/lib/db";
import { toFolderAssignment, toUserFolder, type FolderAssignment, type UserFolder } from "@/lib/metadata-model";

export async function listFolders(userId: string): Promise<UserFolder[]> {
  const rows = await rbacQuery(`SELECT f.*, t.tag FROM folders f LEFT JOIN folder_tags t ON t.folder_id=f.id
    WHERE f.user_id=$1 ORDER BY f.sort, f.created_at, f.id, t.tag`, [userId]);
  const folders = new Map<string, UserFolder>();
  for (const row of rows) {
    const id = String(row.id), folder = folders.get(id) ?? { ...toUserFolder(row), tags: [] };
    folders.set(id, folder);
    if (row.tag != null) folder.tags.push(String(row.tag));
  }
  return [...folders.values()];
}

/** False at the limit. The transaction keeps the count and the next position true until the folder is saved. */
export async function insertFolder(folder: { id: string; userId: string; name: string; createdAt: number }, maxFolders: number): Promise<boolean> {
  const saved = await joinTransaction(q => q(
    `INSERT INTO folders (id, user_id, name, sort, created_at, updated_at)
     SELECT $1, $2, $3, COALESCE(MAX(sort)+1, 0), $4, $4 FROM folders WHERE user_id=$2 HAVING COUNT(*)<$5
     RETURNING id`, [folder.id, folder.userId, folder.name, folder.createdAt, maxFolders]));
  return saved.length > 0;
}

/** Without a name it keeps the one it has. The update holds the folder until the transaction ends. Null if this person has no such folder. */
export async function touchFolder(id: string, userId: string, name: string | undefined, now: number): Promise<Omit<UserFolder, "tags"> | null> {
  const [row] = await rbacQuery("UPDATE folders SET name=COALESCE($1,name), updated_at=$2 WHERE id=$3 AND user_id=$4 RETURNING *", [name ?? null, now, id, userId]);
  return row ? toUserFolder(row) : null;
}

/** The caller has made sure whose folder it is. */
export async function setFolderTags(folderId: string, tags: readonly string[], now: number): Promise<void> {
  await rbacQuery("DELETE FROM folder_tags WHERE folder_id=$1", [folderId]);
  for (const tag of tags) await rbacQuery("INSERT INTO folder_tags(folder_id, tag, added_at) VALUES($1, $2, $3)", [folderId, tag, now]);
}

export async function listFolderTags(folderId: string): Promise<string[]> {
  return (await rbacQuery("SELECT tag FROM folder_tags WHERE folder_id=$1 ORDER BY tag", [folderId])).map(row => String(row.tag));
}

/** False when the site or the user's folder is missing: a failed insert would end the caller's transaction. */
export async function setFolderAssignment(userId: string, siteId: string, folderId: string | null, now = Date.now()): Promise<boolean> {
  if (folderId === null) {
    await rbacQuery("DELETE FROM folder_assignments WHERE user_id=$1 AND site_id=$2", [userId, siteId]);
    return true;
  }
  const filed = await rbacQuery(
    `INSERT INTO folder_assignments (user_id, site_id, folder_id, updated_at)
     SELECT f.user_id, s.id, f.id, $4 FROM folders f JOIN sites s ON s.id=$2 WHERE f.id=$3 AND f.user_id=$1
     ON CONFLICT (user_id, site_id) DO UPDATE SET folder_id=excluded.folder_id, updated_at=excluded.updated_at
     RETURNING site_id`, [userId, siteId, folderId, now]);
  return filed.length > 0;
}

export async function listFolderAssignments(userId: string): Promise<FolderAssignment[]> {
  return (await rbacQuery(
    "SELECT s.id AS site_id, s.slug, a.folder_id FROM folder_assignments a JOIN sites s ON s.id=a.site_id WHERE a.user_id=$1 AND s.deleted_at IS NULL",
    [userId])).map(toFolderAssignment);
}
