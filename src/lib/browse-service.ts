import { accessFromAudience, type FeedEntry } from "@reslope/contracts/directory";
import { canSelectOrganization, type SharingPolicy } from "@reslope/contracts/sharing-policy";
import { EditForbiddenError } from "./auth";
import { access, list } from "./template-catalog";
import { permissionsForRole, resolveViewer } from "./authz";
import { browse } from "./catalog/browse";
import { rbacQuery } from "./db";
import { catalogRows, sidebar } from "./db-catalog";
import { listFolders } from "./db-folders";
import type { DirectoryPage, DirectoryQuery, FeedRelationship } from "./directory-query";
import { toSite, toSummary, type ListViewer, type Row } from "./metadata-model";
import { VIEWER_EDIT_PERMISSIONS, type Permission } from "./rbac";
import { peopleTenants } from "./rbac-access";
import { listTagGroups, loadSiteTags } from "./tags";
import { catchUpThumbnails } from "./thumbnails";
import type { Session, SiteSummary } from "./types";
import { loadSiteParticipants } from "./user-pins";

export type CardCandidate = { slug: string; id: string; publishedTime: number; snapshotTime: number };
type Options = {
  request?: Request;
  onCardCandidates?(batch: CardCandidate[]): void;
  scheduleThumbnailBackfill?: boolean;
  includeFeedRelationships?: boolean;
  countOnlyReadablePins?: boolean;
};

/** People outside the workspace get the name its owner has for everybody, or none. */
function summary(row: Row, pinned: boolean, tenants: Set<string>): SiteSummary {
  const label = (value: unknown) => typeof value === "string" ? value.trim() : "";
  const authorName = label(tenants.has(String(row.tenant_id)) ? row.owner_display_name : row.owner_public_name) || null;
  return { ...toSummary(row), relationship: Number(row.is_owner) ? "owned" : "shared", authorName, pinned };
}

function sharing(row: Row, details: boolean) {
  const audience = row.sharing_audience as SharingPolicy["audience"];
  const access = audience ? { access: accessFromAudience(audience, canSelectOrganization(row.tenant_id as string | null)) } : {};
  if (!details || !Number(row.is_owner)) return access;
  const links = !!Number(row.sharing_links), members = !!Number(row.sharing_members);
  return { ...access, sharingStatus: { links, members, audience, shared: links || members || audience !== "private" } };
}

async function permissionsForPage(rows: Row[], session: Session | null) {
  const permissions: DirectoryPage["permissions"] = {};
  const roles = await rbacQuery("SELECT role_id,permission_code FROM role_permissions");
  const viewer = resolveViewer(new Request("http://directory/"), session);
  for (const site of rows) {
    const codes = roles.flatMap(role => role.role_id === site.resolved_role ? [role.permission_code as Permission] : []);
    if (Number(site.viewer_edit)) codes.push(...VIEWER_EDIT_PERMISSIONS);
    permissions[String(site.slug)] = permissionsForRole(viewer, toSite(site), codes);
  }
  return permissions;
}

/** Use the catalog's version and membership checks, including disabled built-ins.
 * Only the combined page has a limit. Truncating the template matches first would change its total. */
async function templateEntries(request: Request, session: Session, q: string) {
  const actor = await access(request, session).catch(error => {
    if (!(error instanceof EditForbiddenError)) throw error;
  });
  if (!actor) return [];
  const { templates, workspaceId } = await list(actor, { q, offset: 0, limit: Number.MAX_SAFE_INTEGER });
  return templates.map((template): Extract<FeedEntry, { kind: "template" }> => ({ kind: "template", workspaceId, template }));
}

export async function readDirectory(viewer: ListViewer, input: DirectoryQuery, options: Options = {}): Promise<DirectoryPage> {
  const user = viewer.userId ?? null;
  const personal = input.scope !== "public";
  const session = viewer.session ?? (user ? { userId: user } as Session : null);
  const [saved, groups, tenants] = await Promise.all([personal && user ? listFolders(user) : [], personal ? listTagGroups() : [], peopleTenants(session)]);
  const folders = saved.map(({ id, name, createdAt, tags }) => ({ id, name, createdAt, tags }));
  const tagGroups = groups.map(({ name, label }) => ({ name, label }));
  const plan = browse(input, folders);
  const templates = plan.librarySearch && options.request && viewer.session
    ? await templateEntries(options.request, viewer.session, input.q) : [];
  const relationships = !!options.includeFeedRelationships;
  const { rows, matched, owned, ...page } = await catalogRows(user, plan, groups.map(g => g.name), !!options.onCardCandidates, relationships, templates);
  options.onCardCandidates?.(rows.flatMap(row => row.snapshot_time == null ? [] : [{
    slug: String(row.slug), id: String(row.id), publishedTime: Number(row.published_time), snapshotTime: new Date(row.snapshot_time as string).valueOf(),
  }]));
  const rail = personal && user ? await sidebar(user, plan, matched, owned, !!options.countOnlyReadablePins, relationships) : undefined;
  const feedRelationships: Record<string, FeedRelationship> = {};
  if (relationships) for (const row of rows.concat(rail?.pins ?? [])) {
    feedRelationships[String(row.slug)] = Number(row.is_owner) ? "owned" : Number(row.is_shared) ? "shared" : "public";
  }
  const near = rows.filter(row => tenants.has(String(row.tenant_id)));
  const [people, tags] = await Promise.all([loadSiteParticipants(near.map(row => String(row.id))), loadSiteTags(rows.map(row => String(row.id)))]);
  const permissions = personal ? await permissionsForPage(rows, session) : {};
  const assign: Record<string, string> = {};
  const sites = rows.map(row => {
    if (personal && row.folder_id) assign[String(row.slug)] = String(row.folder_id);
    const id = String(row.id);
    return { ...summary(row, !!Number(row.is_pinned), tenants), ...sharing(row, plan.details), participants: people[id] ?? [], tags: tags.get(id) ?? [] };
  });
  const missing = rows.some(row => row.taken_down_at == null && row.kind !== "document" && !row.thumbnail_version);
  if (missing && options.scheduleThumbnailBackfill !== false) catchUpThumbnails();
  return { ...page, sites, tagGroups, permissions, folders: { folders, assign }, ...(relationships && { feedRelationships }),
    pinnedSites: rail?.pins.map(row => summary(row, true, tenants)), pinnedSlugs: rail?.pinnedSlugs, scopeCounts: rail?.scopeCounts };
}
