import type { ArtifactStatus } from "@reslope/contracts/artifact-status";
import { describePermissions } from "@/lib/authz";
import { config } from "@/lib/config";
import { rbacQuery } from "@/lib/db";
import { toSite, type ListViewer } from "@/lib/metadata-model";
import { publicationPolicy } from "@/lib/publication-policy";
import type { RbacQuery } from "@/lib/rbac-store";
import { canReadSite, canReadVersion, readableVersionFilter } from "@/lib/share";
import { publicDiscoverySql } from "@/lib/sharing-sql";
import { siteUrl } from "@/lib/sites";
import { findableSitesSql } from "@/lib/tags";
import type { Session, Site } from "@/lib/types";

const stateOf = (site: Site) => site.lifecycleState ?? "active";
const directRequest = (slug: string, base = "http://localhost") => new Request(new URL(siteUrl(slug), base));

/** Its place among all versions, from 1. */
async function versionNumber(site: Site, versionId: string): Promise<number> {
  const order = config.dbDriver === "postgres" ? "seq" : "rowid";
  const [row] = await rbacQuery(`SELECT COUNT(*) AS n FROM versions WHERE site_id=$1 AND ${order}<=(SELECT ${order} FROM versions WHERE id=$2)`, [site.id, versionId]);
  return Number(row?.n ?? 0);
}

export async function readableReplacement(q: RbacQuery, source: Site, target: Site, session: Session | null, base?: string) {
  if (target.tenantId !== source.tenantId || target.deletedAt || target.takenDownAt || stateOf(target) !== "active" || !target.currentVersionId) return null;
  const [findable] = await q(`SELECT s.id FROM sites s WHERE s.id=$2 AND ${findableSitesSql("$1")}`, [session?.userId ?? null, target.id]);
  if (!findable) return null;
  const request = directRequest(target.slug, base);
  if (!await canReadSite(request, target, session, false) || !await canReadVersion(request, target, target.currentVersionId, session)) return null;
  return request;
}

async function project(site: Site, request: Request, session: Session | null, options: {
  selectedVersionId?: string;
  canManage?: boolean;
  publicOnly?: boolean;
  listVersionNumber?: number;
  replacement?: Site;
}): Promise<ArtifactStatus> {
  const state = stateOf(site);
  const status: ArtifactStatus = { lifecycle: { state }, official: null, recommended: null, draft: Boolean(site.draft) };
  if (options.canManage) status.revision = site.lifecycleRevision ?? 0;
  if (!options.publicOnly && state === "retired" && site.lifecycleReason) status.lifecycle.reason = site.lifecycleReason;

  const allows = options.publicOnly || options.listVersionNumber === undefined
    ? await readableVersionFilter(request, site, session)
    : (id: string) => !site.takenDownAt && (id === site.currentVersionId || id === site.officialVersionId);
  const readable = (version: string) => allows(version) && publicationPolicy.allowsRequestVersion(request, site, version);
  if (site.officialVersionId && await readable(site.officialVersionId)) {
    const number = options.listVersionNumber ?? await versionNumber(site, site.officialVersionId);
    if (number > 0) status.official = { versionId: site.officialVersionId, number };
  }
  if (options.selectedVersionId) {
    const versionId = options.selectedVersionId;
    status.selected = { versionId, role: versionId === status.official?.versionId ? "official" : versionId === site.currentVersionId ? "latest" : "other" };
    // Only for a version that /official lists for this reader too, with the same number.
    const number = versionId === status.official?.versionId ? status.official.number : await readable(versionId) ? await versionNumber(site, versionId) : 0;
    if (number > 0) status.selected.number = number;
  }
  if (state === "active" && !site.draft && !site.takenDownAt) {
    if (status.official) status.recommended = { slug: site.slug, versionId: status.official.versionId, basis: "official" };
    else if (site.currentVersionId && await readable(site.currentVersionId)) status.recommended = { slug: site.slug, versionId: site.currentVersionId, basis: "latest" };
  }
  const target = options.publicOnly ? undefined : options.replacement;
  if (state === "superseded" && target) {
    const targetRequest = await readableReplacement(rbacQuery, site, target, session, request.url);
    if (targetRequest) {
      status.lifecycle.replacement = { slug: target.slug, title: target.title, url: siteUrl(target.slug) };
      if (site.lifecycleReason) status.lifecycle.reason = site.lifecycleReason;
      if (!target.draft) {
        const official = target.officialVersionId && await canReadVersion(targetRequest, target, target.officialVersionId, session);
        status.recommended = { slug: target.slug, versionId: official ? target.officialVersionId! : target.currentVersionId, basis: "replacement" };
      }
    }
  }
  return status;
}

export async function projectStatus(request: Request, site: Site, session: Session | null, selectedVersionId?: string, canManage?: boolean): Promise<ArtifactStatus> {
  const rows = site.lifecycleReplacementId ? await rbacQuery("SELECT * FROM sites WHERE id=$1", [site.lifecycleReplacementId]) : [];
  return project(site, request, session, {
    selectedVersionId,
    canManage: canManage ?? (await describePermissions(request, site, session)).canManageLifecycle,
    replacement: rows[0] && toSite(rows[0]),
  });
}

export async function projectStatuses(viewer: ListViewer | undefined, slugs: readonly string[], publicOnly = false) {
  const statuses = new Map<string, ArtifactStatus>();
  if (!slugs.length) return statuses;
  const unique = [...new Set(slugs)];
  const identity = publicOnly ? [] : [viewer?.userId ?? null, viewer?.anonId ?? null];
  const params = unique.map((_, i) => `$${i + identity.length + 1}`).join(",");
  const order = config.dbDriver === "postgres" ? "seq" : "rowid";
  const scope = publicOnly ? publicDiscoverySql : `(${findableSitesSql("$1")} OR (s.owner_id IS NULL AND s.anon_owner_id=$2))`;
  const rows = await rbacQuery(`SELECT s.*,
    (SELECT COUNT(*) FROM versions ov WHERE ov.site_id=s.id AND ov.${order}<=(SELECT ${order} FROM versions WHERE id=s.official_version_id)) AS official_number
    FROM sites s WHERE s.slug IN (${params}) AND s.deleted_at IS NULL AND (${scope})`, [...identity, ...unique]);
  const sites = rows.map(row => ({ site: toSite(row), officialNumber: Number(row.official_number) }));
  const ids = !publicOnly ? [...new Set(sites.flatMap(({ site }) => site.lifecycleReplacementId ? [site.lifecycleReplacementId] : []))] : [];
  const targets = new Map(ids.length ? (await rbacQuery(`SELECT * FROM sites WHERE id IN (${ids.map((_, i) => `$${i + 1}`).join(",")})`, ids)).map(row => [String(row.id), toSite(row)] as const) : []);
  const session = viewer?.session ?? null;
  for (const { site, officialNumber } of sites) {
    const status = await project(site, directRequest(site.slug), session, {
      publicOnly,
      listVersionNumber: officialNumber,
      replacement: site.lifecycleReplacementId ? targets.get(site.lifecycleReplacementId) : undefined,
    });
    statuses.set(site.slug, status);
  }
  return statuses;
}
