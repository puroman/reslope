import { createHash, randomBytes } from "node:crypto";
import type { ScopePreview, SharingImpact, SharingPolicy, SharingPreview, SharingState } from "@reslope/contracts/sharing-policy";
import { createId, toSite } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import type { Site } from "@/lib/types";
import { SharingRuleError } from "./links";
import { readMainLink, storedPolicy, type Followed, type Origin } from "./main";

type Rows = Awaited<ReturnType<RbacQuery>>;
export interface ScopeContext {
  /** The person sharing. Only their own artifacts follow their folders. */
  userId: string;
  now: number;
  ownerIsGuest(): Promise<boolean>;
  followed(site: Site, moved?: { folderId?: string | null; withoutScope?: string }): Promise<Followed>;
  assertMayShare(site: Site): Promise<void>;
  mayRead(site: Site): Promise<boolean>;
  setMainLink(site: Site, policy: SharingPolicy, origin: Origin): Promise<void>;
}
export interface ScopeChange { enabled: boolean; policy?: SharingPolicy; confirmation?: string; deleteFolder?: boolean }
interface Target { site: Site; before: SharingState; next: Followed; impact: SharingImpact }

/** Names a preview, so a change is applied only while it would still do what the person saw. */
export const fingerprint = (preview: unknown) => createHash("sha256").update(JSON.stringify(preview)).digest("hex");
const CHANGED = "Sharing changed; review the updated impact before confirming";

/** One shared folder of a person, or with a null `folderId` the whole collection. */
export async function readScope(q: RbacQuery, userId: string, folderId: string | null) {
  const [folder] = folderId ? await q("SELECT name FROM folders WHERE id=$1 AND user_id=$2", [folderId, userId]) : [];
  if (folderId && !folder) throw new SharingRuleError("Folder not found", 404);
  const [row] = await q("SELECT * FROM sharing_scopes WHERE owner_id=$1 AND COALESCE(folder_id,'')=$2", [userId, folderId ?? ""]);
  return {
    name: folder ? String(folder.name) : null,
    stored: row && { id: String(row.id), token: String(row.token), enabled: Number(row.enabled) === 1, revision: Number(row.revision), policy: storedPolicy(row) },
  };
}

/** A person's artifacts that can follow a scope now. Ones taken down, or in an organization they left, cannot. */
export async function sitesInScope(q: RbacQuery, userId: string, folderId: string | null): Promise<Rows> {
  return q(
    `SELECT s.*,t.name AS tenant_name,st.source AS sharing_source,st.source_id AS sharing_source_id,st.revision AS sharing_revision
       FROM sites s JOIN tenants t ON t.id=s.tenant_id AND t.disabled_at IS NULL
       JOIN tenant_members m ON m.tenant_id=s.tenant_id AND m.user_id=s.owner_id LEFT JOIN site_sharing_state st ON st.site_id=s.id
      WHERE s.owner_id=$1 AND s.deleted_at IS NULL AND s.taken_down_at IS NULL
        ${folderId ? "AND EXISTS (SELECT 1 FROM folder_assignments a WHERE a.site_id=s.id AND a.user_id=$1 AND a.folder_id=$2)" : ""} ORDER BY s.id`,
    folderId ? [userId, folderId] : [userId],
  );
}

/** Everything filed in the folder that is not in `sites`, such as other people's artifacts. */
export async function countExcluded(q: RbacQuery, userId: string, folderId: string | null, sites: Rows): Promise<number> {
  if (!folderId) return 0;
  const [filed] = await q("SELECT COUNT(*) AS n FROM folder_assignments WHERE user_id=$1 AND folder_id=$2", [userId, folderId]);
  return Number(filed.n) - sites.length;
}

function target(row: Rows[number], site: Site, before: SharingState, next: Followed): Target {
  const changed = before.policy.audience !== next.policy.audience || before.policy.comments !== next.policy.comments;
  return { site, before, next, impact: {
    slug: site.slug, title: site.title, tenantName: String(row.tenant_name), before: before.policy, after: next.policy,
    source: next.source, sourceName: next.sourceName, changed,
  } };
}

/** What an artifact gets when it leaves a scope. A guest's stays private, so guests can always stop sharing. */
async function afterLeaving(next: Followed, context: ScopeContext): Promise<Followed> {
  if (next.policy.audience === "private" || !await context.ownerIsGuest()) return next;
  return { policy: { ...next.policy, audience: "private" }, source: "manual", sourceId: null, sourceName: null };
}

/** Previews a change to a scope, or applies it when `confirmation` names the current preview. */
export async function changeScope(q: RbacQuery, folderId: string | null, change: ScopeChange, context: ScopeContext): Promise<ScopePreview> {
  const { name, stored } = await readScope(q, context.userId, folderId), id = stored?.id ?? createId("scope");
  const policy = change.policy ?? stored?.policy ?? { audience: "tenant", comments: true };
  const starting = change.enabled && !stored?.enabled;
  const rows = await sitesInScope(q, context.userId, folderId), targets: Target[] = [];
  for (const row of rows) {
    const site = toSite(row), before = await readMainLink(q, site);
    if (change.enabled && !folderId && (await context.followed(site)).source === "folder") continue;
    if (!starting && row.sharing_source_id !== id) continue; // Set by hand since; only a fresh start replaces that.
    targets.push(target(row, site, before, change.enabled
      ? { policy, source: folderId ? "folder" : "all", sourceId: id, sourceName: name }
      : await afterLeaving(await context.followed(site, { withoutScope: id }), context)));
  }
  const items = targets.map(({ impact }) => impact);
  const preview: ScopePreview = {
    confirmation: fingerprint({
      user: context.userId, folderId, enabled: change.enabled, policy, deleteFolder: change.deleteFolder, revision: stored?.revision,
      rows: rows.map(row => [row.id, row.updated_at, row.sharing_revision]), items,
    }),
    scope: { enabled: stored?.enabled ?? false, revision: stored?.revision ?? 0 },
    requiresConfirmation: starting || !change.enabled || Boolean(change.deleteFolder) || Boolean(stored && stored.policy.audience !== policy.audience)
      || targets.some(({ before, next }) => before.source !== next.source || before.sourceId !== next.sourceId || before.policy.audience !== next.policy.audience),
    items, excluded: await countExcluded(q, context.userId, folderId, rows), unchanged: rows.length - items.length,
  };
  if (!change.confirmation) return preview;
  if (change.confirmation !== preview.confirmation) throw new SharingRuleError(CHANGED, 409);
  if (change.deleteFolder && (!folderId || change.enabled)) throw new SharingRuleError("Disable the folder before deleting it");

  // A stopped scope's address never works again: starting it anew gives a new one.
  const token = stored?.enabled ? stored.token : randomBytes(24).toString("base64url");
  const save = () => q(
    `INSERT INTO sharing_scopes(id,owner_id,folder_id,token,enabled,audience,comments,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT(owner_id,COALESCE(folder_id,'')) DO UPDATE SET token=excluded.token,enabled=excluded.enabled,audience=excluded.audience,
       comments=excluded.comments,revision=sharing_scopes.revision+1,updated_at=excluded.updated_at`,
    [id, context.userId, folderId, token, Number(change.enabled), policy.audience, Number(policy.comments), context.now],
  );
  if (!stored) await save();
  for (const { site, next } of targets) {
    await context.assertMayShare(site);
    await context.setMainLink(site, next.policy, next);
  }
  if (stored) await save(); // After its followers: they count as closed as soon as the scope says something else.
  if (!change.enabled) await q("UPDATE site_sharing_state SET source_id=NULL,revision=revision+1,pending=0,updated_at=$1 WHERE source_id=$2", [context.now, id]);
  if (change.deleteFolder) {
    await q("DELETE FROM folder_assignments WHERE folder_id=$1 AND user_id=$2", [folderId, context.userId]);
    await q("DELETE FROM folders WHERE id=$1 AND user_id=$2", [folderId, context.userId]);
  }
  return { ...preview, applied: true, pending: 0 };
}

/** Previews or applies filing artifacts in a folder. Access changes only on the way into or out of a shared folder. */
export async function moveSites(q: RbacQuery, slugs: string[], folderId: string | null, confirmation: string | undefined, context: ScopeContext): Promise<SharingPreview> {
  if (new Set(slugs).size !== slugs.length) throw new SharingRuleError("Duplicate documents");
  if (folderId) await readScope(q, context.userId, folderId);
  const seen: unknown[] = [], ids: string[] = [], targets: Target[] = [], outdated: string[] = [];
  let excluded = 0;
  for (const slug of slugs) {
    const [row] = await q(
      `SELECT s.*,t.name AS tenant_name,a.folder_id AS filed_in,st.source AS sharing_source FROM sites s JOIN tenants t ON t.id=s.tenant_id AND t.disabled_at IS NULL
         LEFT JOIN site_sharing_state st ON st.site_id=s.id
         LEFT JOIN folder_assignments a ON a.site_id=s.id AND a.user_id=$2
        WHERE s.slug=$1 AND s.deleted_at IS NULL`,
      [slug, context.userId],
    );
    const site = row && toSite(row);
    if (!site || (site.ownerId !== context.userId && !await context.mayRead(site))) throw new SharingRuleError("Document not found", 404);
    const before = await readMainLink(q, site), filedIn = row.filed_in ?? null;
    ids.push(site.id);
    seen.push([site.id, site.ownerId, site.updatedAt, before.revision, filedIn]);
    if (site.ownerId !== context.userId) { excluded++; continue; }
    if (filedIn === folderId) continue;
    await context.assertMayShare(site);
    const next = await context.followed(site, { folderId });
    if (next.source === "folder") targets.push(target(row, site, before, next));
    else if (before.source === "folder") targets.push(target(row, site, before, await afterLeaving(next, context)));
    else if (row.sharing_source === "folder") outdated.push(site.id);
  }
  const items = targets.map(({ impact }) => impact);
  const preview: SharingPreview = {
    confirmation: fingerprint({ user: context.userId, folderId, seen, items, sources: targets.map(({ next }) => next.sourceId) }),
    items, excluded, unchanged: slugs.length - targets.length - excluded,
  };
  if (!confirmation) return preview;
  if (confirmation !== preview.confirmation) throw new SharingRuleError(CHANGED, 409);
  for (const siteId of ids) {
    if (!folderId) await q("DELETE FROM folder_assignments WHERE user_id=$1 AND site_id=$2", [context.userId, siteId]);
    else await q(
      `INSERT INTO folder_assignments(user_id,site_id,folder_id,updated_at) VALUES($1,$2,$3,$4)
       ON CONFLICT(user_id,site_id) DO UPDATE SET folder_id=excluded.folder_id,updated_at=excluded.updated_at`,
      [context.userId, siteId, folderId, context.now],
    );
  }
  for (const { site, next } of targets) await context.setMainLink(site, next.policy, next);
  // Closed because it missed a change to the folder it leaves. It must not open when that folder gets its old policy back.
  for (const siteId of outdated) await q("UPDATE site_sharing_state SET source_id=NULL,revision=revision+1,updated_at=$1 WHERE site_id=$2", [context.now, siteId]);
  return { ...preview, applied: true, pending: 0 };
}

/** Plain filing shows no preview, so it may not touch a shared folder: neither `folderId` nor the one `siteId` is in. */
export async function assertFoldersNotShared(q: RbacQuery, userId: string, touched: { folderId: string | null; siteId?: string }): Promise<void> {
  const shared = await q(
    `SELECT id FROM sharing_scopes WHERE owner_id=$1 AND enabled=1 AND (folder_id=$2
       OR folder_id IN (SELECT folder_id FROM folder_assignments WHERE user_id=$1 AND site_id=$3)) LIMIT 1`,
    [userId, touched.folderId, touched.siteId ?? null],
  );
  if (shared.length) throw new SharingRuleError("Review sharing changes before moving or deleting this folder", 409);
}
