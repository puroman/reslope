import type { SharingPolicy, SharingSource, SharingState } from "@reslope/contracts/sharing-policy";
import type { RbacQuery } from "@/lib/rbac-store";
import { mainSharingActiveSql } from "@/lib/sharing-sql";
import type { Site, Visibility } from "@/lib/types";
import { revokeLinks, SharingRuleError } from "./links";
import { replaceMainPasscode, syncMainPasscode } from "./passcodes";

type Audience = SharingPolicy["audience"];
type Row = Record<string, unknown>;
export interface Origin { source: SharingSource; sourceId: string | null }
export interface Followed extends Origin { policy: SharingPolicy; sourceName: string | null }
/** What the deployment gives a new artifact when neither its owner nor the organization chose. */
export interface Fallback { audience: Audience; comments: boolean; configured: boolean }
export interface MainLinkContext {
  now: number;
  fallback: Fallback;
  ownerIsGuest(): Promise<boolean>;
  /** Refuses an audience the artifact's owner may not open it to. */
  assertMayOpen(audience: Audience): Promise<void>;
  /** Runs after the link was written. Decides whether content that is served without a sandbox may become public this way. */
  opened(audience: Audience, before: Audience, origin: Origin): Promise<void>;
  audit(action: string, detail: string): Promise<void>;
}
export interface MainLinkChange {
  action: "custom" | "follow" | "stop" | "reset-passcode"; policy?: SharingPolicy; expectedRevision?: number;
  /** What the person was told that "follow" applies. Its terms have a revision of their own. */
  expectedFollow?: Origin & { policy: SharingPolicy };
}

const changed = () => new SharingRuleError("Sharing settings changed; refresh before trying again.", 409);
const MANUAL: Origin = { source: "manual", sourceId: null };
const CLOSED: SharingPolicy = { audience: "private", comments: false };

export const storedPolicy = (row: Row): SharingPolicy => ({ audience: row.audience as Audience, comments: Number(row.comments) === 1 });
/** Who may open the artifact without signing in, which is all that `sites.visibility` records. */
const visibilityFor = (audience: Audience): Visibility => audience === "public" ? "public" : audience === "anyone" ? "unlisted" : "private";

/** False once the folder an artifact follows is no longer shared, has other terms or belongs to a previous owner. */
export async function mainLinkActive(q: RbacQuery, siteId: string): Promise<boolean> {
  return (await q(`SELECT s.id FROM sites s WHERE s.id=$1 AND ${mainSharingActiveSql}`, [siteId])).length > 0;
}

async function load(q: RbacQuery, site: Site): Promise<{ state: SharingState; active: boolean }> {
  const [row] = await q(
    `SELECT st.audience,st.comments,st.source,st.source_id,st.revision,f.name,c.main_policy,
       CASE WHEN ${mainSharingActiveSql} THEN 1 ELSE 0 END AS active
       FROM sites s LEFT JOIN site_sharing_state st ON st.site_id=s.id
       LEFT JOIN sharing_scopes sc ON sc.id=st.source_id LEFT JOIN folders f ON f.id=sc.folder_id
       LEFT JOIN site_comment_settings c ON c.site_id=s.id WHERE s.id=$1`,
    [site.id],
  );
  const revision = Number(row?.revision ?? 0), active = Number(row?.active) === 1;
  if (row?.source && !active) return { active, state: { policy: CLOSED, ...MANUAL, sourceName: null, revision, pending: false } };
  const policy: SharingPolicy = row?.source ? storedPolicy(row)
    : { audience: site.visibility === "unlisted" ? "anyone" : site.visibility, comments: row?.main_policy !== "off" };
  return {
    active,
    state: {
      policy, source: (row?.source ?? "default") as SharingSource, sourceId: (row?.source_id ?? null) as string | null,
      sourceName: (row?.name ?? null) as string | null, revision, pending: false,
    },
  };
}
export const readMainLink = async (q: RbacQuery, site: Site) => (await load(q, site)).state;

/** Reads the main link and refuses a change that was confirmed for an earlier revision of it. */
export async function readExpected(q: RbacQuery, site: Site, revision: number | undefined): Promise<SharingState> {
  const current = await readMainLink(q, site);
  if (revision !== undefined && revision !== current.revision) throw changed();
  return current;
}

/** Moves the revision after a change beside the link, such as who may edit through it or who owns it. An artifact without a stored link gets the one it has. */
export async function moveRevision(q: RbacQuery, site: Site, now: number): Promise<void> {
  const { policy } = await readMainLink(q, site);
  await q(
    `INSERT INTO site_sharing_state(site_id,owner_id,audience,comments,source,revision,updated_at) VALUES($1,$2,$3,$4,'default',1,$5)
     ON CONFLICT(site_id) DO UPDATE SET revision=site_sharing_state.revision+1,updated_at=excluded.updated_at`,
    [site.id, site.ownerId, policy.audience, Number(policy.comments), now],
  );
}

/** The people of a team link among `userIds`, and what they may do. Open links and passcodes need no account. */
export async function mainLinkRoles(q: RbacQuery, site: Site, userIds: string[]): Promise<Map<string, "viewer" | "commenter">> {
  if (!userIds.length || site.takenDownAt || site.deletedAt) return new Map();
  const rows = await q(
    `SELECT u.id,st.comments FROM sites s JOIN site_sharing_state st ON st.site_id=s.id
       JOIN tenants t ON t.id=s.tenant_id AND t.disabled_at IS NULL
       JOIN users u ON u.disabled_at IS NULL AND u.guest_since IS NULL AND u.id IN (${userIds.map((_, index) => `$${index + 2}`).join(",")})
      WHERE s.id=$1 AND ${mainSharingActiveSql} AND (st.audience='login' OR (st.audience='tenant'
        AND EXISTS (SELECT 1 FROM tenant_members m WHERE m.tenant_id=s.tenant_id AND m.user_id=u.id)))`,
    [site.id, ...userIds],
  );
  return new Map(rows.map(row => [String(row.id), Number(row.comments) ? "commenter" : "viewer"]));
}

/** The policy new artifacts get: the person's own choice, then the organization's, then the deployment's. */
export async function readDefaultPolicy(q: RbacQuery, userId: string, tenantId: string, fallback: Fallback) {
  const rows = await q("SELECT user_id,audience,comments FROM sharing_defaults WHERE tenant_id=$1 AND user_id IN ($2,'')", [tenantId, userId]);
  const own = rows.find(row => row.user_id === userId), tenant = rows.find(row => row.user_id === "");
  const tenantPolicy = tenant ? storedPolicy(tenant) : { audience: fallback.audience, comments: fallback.comments };
  return { policy: own ? storedPolicy(own) : tenantPolicy, tenantPolicy, inherited: !own, configured: rows.length > 0 || fallback.configured };
}

/** Saves or, with null, clears a person's default for one organization. An empty `userId` is the organization's own default. */
export async function saveDefaultPolicy(q: RbacQuery, userId: string, tenantId: string, policy: SharingPolicy | null, now: number): Promise<void> {
  if (!policy) await q("DELETE FROM sharing_defaults WHERE tenant_id=$1 AND user_id=$2", [tenantId, userId]);
  else await q(
    `INSERT INTO sharing_defaults(tenant_id,user_id,audience,comments,updated_at) VALUES($1,$2,$3,$4,$5)
     ON CONFLICT(tenant_id,user_id) DO UPDATE SET audience=excluded.audience,comments=excluded.comments,updated_at=excluded.updated_at`,
    [tenantId, userId, policy.audience, Number(policy.comments), now],
  );
}

/** What an artifact follows when nobody set it by hand: its shared folder, the shared collection, or the default. */
export async function followedPolicy(q: RbacQuery, site: Pick<Site, "id" | "ownerId" | "tenantId">, fallback: Fallback, moved: { folderId?: string | null; withoutScope?: string } = {}): Promise<Followed> {
  let folderId = moved.folderId;
  if (folderId === undefined) {
    const [filed] = await q("SELECT folder_id FROM folder_assignments WHERE user_id=$1 AND site_id=$2", [site.ownerId!, site.id]);
    folderId = (filed?.folder_id ?? null) as string | null;
  }
  const scopes = (await q(
    `SELECT sc.id,sc.folder_id,sc.audience,sc.comments,f.name FROM sharing_scopes sc LEFT JOIN folders f ON f.id=sc.folder_id
      WHERE sc.owner_id=$1 AND sc.enabled=1 AND (sc.folder_id IS NULL OR sc.folder_id=$2)`,
    [site.ownerId!, folderId],
  )).filter(row => row.id !== moved.withoutScope);
  const scope = scopes.find(row => row.folder_id) ?? scopes[0];
  if (!scope) return { policy: (await readDefaultPolicy(q, site.ownerId!, site.tenantId, fallback)).policy, source: "default", sourceId: null, sourceName: null };
  return { policy: storedPolicy(scope), source: scope.folder_id ? "folder" : "all", sourceId: String(scope.id), sourceName: (scope.name ?? null) as string | null };
}

/** Every change to a main link is written here, so the three tables that describe it agree. */
async function write(q: RbacQuery, site: Site, policy: SharingPolicy, origin: Origin, context: MainLinkContext): Promise<SharingPolicy> {
  await context.assertMayOpen(policy.audience);
  const { state: before, active } = await load(q, site);
  await syncMainPasscode(q, site.id, policy.audience === "passcode");
  await q("UPDATE sites SET visibility=$1 WHERE id=$2", [visibilityFor(policy.audience), site.id]);
  await q(
    `INSERT INTO site_sharing_state(site_id,owner_id,audience,comments,source,source_id,revision,updated_at) VALUES($1,$2,$3,$4,$5,$6,1,$7)
     ON CONFLICT(site_id) DO UPDATE SET owner_id=excluded.owner_id,audience=excluded.audience,comments=excluded.comments,source=excluded.source,
       source_id=excluded.source_id,revision=site_sharing_state.revision+1,pending=0,updated_at=excluded.updated_at`,
    [site.id, site.ownerId, policy.audience, Number(policy.comments), origin.source, origin.sourceId, context.now],
  );
  // Discussions limited to members stay limited while comments stay on, unless the link had already closed.
  await q(
    `INSERT INTO site_comment_settings(site_id,main_policy,reader_access,updated_at) VALUES($1,$2,0,$3)
     ON CONFLICT(site_id) DO UPDATE SET updated_at=excluded.updated_at,main_policy=CASE
       WHEN $4=1 AND (site_comment_settings.main_policy='off')=(excluded.main_policy='off') THEN site_comment_settings.main_policy ELSE excluded.main_policy END`,
    [site.id, policy.comments ? "login" : "off", context.now, Number(active)],
  );
  await context.opened(policy.audience, before.policy.audience, origin);
  return before.policy;
}

export async function setMainLink(q: RbacQuery, site: Site, policy: SharingPolicy, origin: Origin, context: MainLinkContext): Promise<void> {
  const before = await write(q, site, policy, origin, context);
  await context.audit("sharing.main", JSON.stringify({ before, requested: policy, source: origin.source, sourceId: origin.sourceId, pending: false }));
}

/** Keeps the present access apart from `patch`, and stops following a folder or default. It never opens a link by itself. */
export async function detachMainLink(q: RbacQuery, site: Site, patch: Partial<SharingPolicy>, context: MainLinkContext): Promise<void> {
  const next = { ...(await readMainLink(q, site)).policy, ...patch };
  const shut = site.visibility === "private" && visibilityFor(next.audience) !== "private";
  if (!patch.audience && next.audience !== "private" && (shut || await context.ownerIsGuest())) next.audience = "private";
  await setMainLink(q, site, next, MANUAL, context);
}

/** Access for a new artifact. `ceiling` is the source's visibility for a copy; `waiting` keeps it private until access is chosen. */
export async function startMainLink(q: RbacQuery, site: Site, context: MainLinkContext, { ceiling, waiting = false }: { ceiling?: Visibility; waiting?: boolean } = {}): Promise<void> {
  if (!site.ownerId) return;
  const { policy, source, sourceId } = await followedPolicy(q, site, context.fallback);
  const guest = policy.audience !== "private" && await context.ownerIsGuest();
  if (!waiting && !guest && source === "default" && !(await readDefaultPolicy(q, site.ownerId, site.tenantId, context.fallback)).configured) return;
  const audience = waiting || guest || ceiling === "private" ? "private"
    : ceiling === "unlisted" && policy.audience === "public" ? "anyone" : policy.audience;
  const follows = !waiting && audience === policy.audience;
  await setMainLink(q, site, { ...policy, audience }, follows ? { source, sourceId } : MANUAL, context);
}

export async function changeMainLink(q: RbacQuery, site: Site, change: MainLinkChange, context: MainLinkContext): Promise<SharingState> {
  const current = await readExpected(q, site, change.expectedRevision);
  if (change.action === "reset-passcode") {
    if (current.policy.audience !== "passcode") throw new SharingRuleError("This link does not need a passcode", 409);
    await replaceMainPasscode(q, site.id);
    await moveRevision(q, site, context.now);
    await context.audit("sharing.passcode.reset", "Reset main link passcode");
  } else if (change.action === "stop") {
    await q("DELETE FROM role_bindings WHERE resource_site_id=$1", [site.id]);
    await revokeLinks(q, site.id, context.now);
    await q("DELETE FROM app_invitations WHERE site_id=$1", [site.id]);
    await setMainLink(q, site, CLOSED, MANUAL, context);
  } else if (change.action === "follow") {
    if (!site.ownerId) throw new SharingRuleError("Account-owned documents are required");
    const followed = await followedPolicy(q, site, context.fallback), seen = change.expectedFollow;
    if (seen && (seen.source !== followed.source || seen.sourceId !== followed.sourceId
      || seen.policy.audience !== followed.policy.audience || seen.policy.comments !== followed.policy.comments)) throw changed();
    await setMainLink(q, site, followed.policy, followed, context);
  } else {
    if (!change.policy) throw new SharingRuleError("A policy is required");
    await setMainLink(q, site, change.policy, MANUAL, context);
  }
  return readMainLink(q, site);
}

/** How open a copy may be: never more than the source, and private unless it copies what readers see now. */
export async function copyCeiling(q: RbacQuery, source: Site, versionId: string, requested: Visibility): Promise<Visibility> {
  if (requested === "private" || source.visibility === "private" || versionId !== source.currentVersionId || !await mainLinkActive(q, source.id)) return "private";
  return source.visibility === "unlisted" ? "unlisted" : requested;
}
