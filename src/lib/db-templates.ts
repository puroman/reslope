import type { RbacQuery } from "@/lib/rbac-store";
import { rbacQuery as query } from "@/lib/db";
import { createId, toSite, type Row } from "@/lib/metadata-model";
import { moveRevision } from "@/lib/sharing/main";
import { findableSitesSql } from "@/lib/tags";
import { canManage, type Audience, type Save, type Update } from "@/lib/template-library";
import type { Site, Version } from "@/lib/types";

export async function membership(userId: string, requested: string | null) {
  const [row] = await query(`SELECT t.id,t.name,m.role FROM users u
    JOIN authorization_tenant_members m ON m.user_id=u.id AND m.tenant_id=COALESCE($2,u.tenant_id)
    JOIN tenants t ON t.id=m.tenant_id AND t.disabled_at IS NULL
    WHERE u.id=$1 AND u.disabled_at IS NULL AND u.guest_since IS NULL AND t.id<>'anonymous'`, [userId, requested]);
  return row && { workspaceId: String(row.id), workspaceName: String(row.name), admin: row.role === "admin" };
}

/** The workspace of a saved template, if this person belongs to it. Whether they may see the template is checked afterwards. */
export async function workspaceOf(userId: string, id: string) {
  const [row] = await query(`SELECT a.tenant_id FROM artifact_templates a
    JOIN authorization_tenant_members m ON m.tenant_id=a.tenant_id AND m.user_id=$1
    JOIN tenants t ON t.id=a.tenant_id AND t.disabled_at IS NULL WHERE a.id=$2`, [userId, id]);
  return row ? String(row.tenant_id) : null;
}

export async function workspaces(userId: string) {
  const rows = await query(`SELECT t.id,t.name FROM authorization_tenant_members m
    JOIN tenants t ON t.id=m.tenant_id AND t.disabled_at IS NULL
    WHERE m.user_id=$1 AND t.id<>'anonymous' ORDER BY t.name,t.id`, [userId]);
  return rows.map(row => ({ workspaceId: String(row.id), workspaceName: String(row.name) }));
}

function entry(row: Row, actor: Audience) {
  const scope = row.scope === "workspace" ? "workspace" as const : "personal" as const;
  return {
    site: toSite(row), binding: row.binding_id as string | null,
    metadata: {
      id: String(row.template_id), scope, versionId: String(row.version_id),
      canManage: canManage(actor, scope, String(row.creator_id)),
      title: String(row.template_title), aliases: JSON.parse(String(row.aliases)) as string[],
      description: String(row.description), instructions: String(row.instructions),
    },
  };
}

/** A grant on the snapshot never implies access to the original, or vice versa. */
const selection = (extra = "") => `SELECT s.*${extra},a.id AS template_id,a.title AS template_title,a.version_id,a.scope,a.creator_id,
    a.description,a.aliases,a.instructions,a.binding_id FROM artifact_templates a
    JOIN sites s ON s.id=a.site_id AND s.tenant_id=a.tenant_id`;

/** Who published the saved version and what it looks like. Readers belong to its workspace, so they see the name used there.
 * If that person has no name, or the audit log no longer says who it was, nobody is named: never somebody else.
 * One picture is kept per artifact, so a picture of another version is left out. */
const portrait = `,v.created_at AS version_created_at,
    (SELECT u.display_name FROM audit_log l LEFT JOIN users u ON u.id=l.actor_user_id
      WHERE l.site_id=s.id AND l.version_id=v.id AND l.action IN ('create','edit','rollback','fork') ORDER BY l.created_at,l.id LIMIT 1) AS author_name,
    (SELECT p.version_id || CASE WHEN p.preview_revision>0 THEN '.p' || CAST(p.preview_revision AS TEXT) ELSE '' END
      FROM site_thumbnails p WHERE p.site_id=s.id AND p.version_id=v.id AND p.status='ready') AS thumbnail_version`;

/** Only deletion may look past lost read access. Do not return the source or metadata to the caller. */
export async function removable(actor: Audience, id: string) {
  const [row] = await query(`${selection()} WHERE a.id=$1 AND a.tenant_id=$2`, [id, actor.workspaceId]);
  if (!row) return;
  const result = entry(row, actor);
  return result.metadata.canManage ? result : undefined;
}

export async function candidates(actor: Audience, id?: string) {
  const columns = `${portrait},v.capabilities AS declaration,
    EXISTS (SELECT 1 FROM authorization_site_members sm WHERE sm.site_id=s.id AND sm.user_id=$1 AND sm.subject_type='tenant') AS member_grant`;
  const rows = await query(`${selection(columns)}
    JOIN versions v ON v.site_id=s.id AND v.id=a.version_id
    JOIN authorization_tenant_members m ON m.user_id=$1 AND m.tenant_id=s.tenant_id
    WHERE a.tenant_id=$2 AND ((a.creator_id=$1 AND s.owner_id=a.creator_id) OR a.scope='workspace')
      AND s.taken_down_at IS NULL AND NOT s.draft AND s.lifecycle_state='active'
      AND ${findableSitesSql("$1")} ${id ? "AND a.id=$3" : ""}`,
  [actor.userId, actor.workspaceId, ...(id ? [id] : [])]);
  return rows.map(row => ({
    ...entry(row, actor), memberGrant: Boolean(row.member_grant),
    portrait: {
      sourceSlug: String(row.slug), versionCreatedAt: Number(row.version_created_at),
      ...(String(row.author_name ?? "").trim() && { authorName: String(row.author_name).trim() }),
      ...(row.thumbnail_version != null && { thumbnailVersion: String(row.thumbnail_version) }),
    },
    capabilities: JSON.parse(String(row.declaration)) as Version["capabilities"],
  }));
}

export async function insert(actor: Audience, id: string, site: Site, versionId: string, data: Save) {
  const now = Date.now(), binding = data.scope === "workspace" ? createId("binding") : null;
  if (binding) {
    await query(`INSERT INTO role_bindings(id,subject_type,subject_tenant_id,resource_type,resource_site_id,
      role_id,created_by,created_at,updated_at) VALUES($1,'tenant',$2,'site',$3,'viewer',$4,$5,$5)`,
    [binding, actor.workspaceId, site.id, actor.userId, now]);
    await moveRevision(query, site, now);
  }
  await query(`INSERT INTO artifact_templates(id,tenant_id,creator_id,site_id,version_id,scope,binding_id,
    title,description,aliases,instructions,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
  [id, actor.workspaceId, actor.userId, site.id, versionId, data.scope, binding, data.title,
    data.description, JSON.stringify(data.aliases), data.instructions, now]);
}

export async function change(record: ReturnType<typeof entry>, patch?: Update) {
  const { metadata, site, binding } = record;
  if (patch) {
    const next = { ...metadata, ...patch };
    await query("UPDATE artifact_templates SET title=$2,description=$3,aliases=$4,instructions=$5 WHERE id=$1",
      [metadata.id, next.title, next.description, JSON.stringify(next.aliases), next.instructions]);
    return;
  }
  await query("DELETE FROM artifact_templates WHERE id=$1", [metadata.id]);
  if (binding) {
    const revoked = await query(`DELETE FROM role_bindings WHERE id=$1 AND resource_site_id=$2
      AND role_id='viewer' AND revision=1 RETURNING id`, [binding, site.id]);
    if (revoked.length) await moveRevision(query, site, Date.now());
    else if ((await query("SELECT id FROM role_bindings WHERE id=$1 AND resource_site_id=$2", [binding, site.id])).length) {
      return { grantRetained: true };
    }
  }
}

export type Key = { requestId: string; fingerprint: string };
export async function receipt(actor: Audience, key: Key) {
  const [row] = await query(`SELECT template_id,site_id,version_id,fingerprint FROM template_requests
    WHERE tenant_id=$1 AND user_id=$2 AND request_id=$3`, [actor.workspaceId, actor.userId, key.requestId]);
  return row && { templateId: String(row.template_id), siteId: row.site_id as string | null,
    versionId: String(row.version_id), fingerprint: String(row.fingerprint) };
}

export function record(actor: Audience, key: Key, templateId: string, versionId: string, siteId?: string) {
  return query(`INSERT INTO template_requests(tenant_id,user_id,request_id,fingerprint,template_id,site_id,version_id)
    VALUES($1,$2,$3,$4,$5,$6,$7)`, [actor.workspaceId, actor.userId, key.requestId, key.fingerprint, templateId, siteId ?? null, versionId]);
}
