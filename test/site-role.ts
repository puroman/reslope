import { createId } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";

const binding = "FROM role_bindings WHERE resource_site_id=$1 AND subject_user_id=$2";
const grant = "INSERT INTO role_bindings(id,subject_type,subject_user_id,resource_type,resource_site_id," +
  "role_id,created_by,created_at,updated_at) VALUES($1,'user',$2,'site',$3,$4,$5,$6,$6)";
const change = "UPDATE role_bindings SET role_id=$1,updated_at=$2,revision=revision+1 WHERE id=$3";

export async function putUserSiteRole(
  q: RbacQuery, siteId: string, userId: string, role: string | null, actor: string | null,
) {
  const [current] = await q("SELECT id " + binding, [siteId, userId]);
  if (role === null) {
    await q("DELETE " + binding, [siteId, userId]);
    return;
  }

  const name = role === "admin" ? "site-admin" : role;
  const time = Date.now();
  if (!current) {
    await q(grant, [createId("binding"), userId, siteId, name, actor, time]);
    return;
  }
  await q(change, [name, time, current.id as string]);
}
