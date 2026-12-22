import { rbacQuery } from "@/lib/db";
import { putUserSiteRole } from "../site-role";

export const addCollaborator = async (siteId: string, userId: string, grantedBy: string | null = null): Promise<void> => {
  await putUserSiteRole(rbacQuery, siteId, userId, "editor", grantedBy);
};

// Model the three historical ownership changes without going through current sharing policy.
async function changeOwner(target: "claim" | "transfer" | "adopt", id: string, account: string) {
  const adopting = target === "adopt";
  const match = adopting ? "anon_owner_id" : "id";
  const unclaimed = target === "transfer" ? "" : " AND owner_id IS NULL";
  const rows = await rbacQuery(
    `UPDATE sites SET owner_id=$1, updated_at=$2,
       tenant_id=CASE WHEN tenant_id='anonymous' THEN 'init' ELSE tenant_id END
       ${adopting ? ", anon_owner_id=NULL" : ""}
     WHERE deleted_at IS NULL AND ${match}=$3${unclaimed} RETURNING id`,
    [account, Date.now(), id],
  );
  return rows.length;
}

export async function setSiteOwnerIfUnowned(siteId: string, ownerId: string) {
  return await changeOwner("claim", siteId, ownerId) === 1;
}
export async function transferSiteOwner(siteId: string, userId: string) {
  await changeOwner("transfer", siteId, userId);
}
export const adoptAnonymousSites = (anonOwnerId: string, userId: string) => changeOwner("adopt", anonOwnerId, userId);
