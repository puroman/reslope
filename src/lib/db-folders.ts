import { rbacQuery, rbacTransaction } from "@/lib/db";
import { toFolderAssignment, toUserFolder, type FolderAssignment, type UserFolder } from "@/lib/metadata-model";

export async function listFolders(userId: string): Promise<UserFolder[]> {
  return (await rbacQuery("SELECT * FROM folders WHERE user_id=$1 ORDER BY sort, created_at", [userId])).map(toUserFolder);
}

/** False at the limit. The transaction keeps the count and the next position true until the folder is saved. */
export async function insertFolder(folder: { id: string; userId: string; name: string; createdAt: number }, maxFolders: number): Promise<boolean> {
  const saved = await rbacTransaction(q => q(
    `INSERT INTO folders (id, user_id, name, sort, created_at, updated_at)
     SELECT $1, $2, $3, COALESCE(MAX(sort)+1, 0), $4, $4 FROM folders WHERE user_id=$2 HAVING COUNT(*)<$5
     RETURNING id`, [folder.id, folder.userId, folder.name, folder.createdAt, maxFolders]));
  return saved.length > 0;
}

export async function renameFolder(id: string, userId: string, name: string, now = Date.now()): Promise<boolean> {
  return (await rbacQuery("UPDATE folders SET name=$1, updated_at=$2 WHERE id=$3 AND user_id=$4 RETURNING id", [name, now, id, userId])).length > 0;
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
