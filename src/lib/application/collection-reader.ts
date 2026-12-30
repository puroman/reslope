import type { CollectionReader } from "@reslope/contracts/browser";
import { errorResponse, privateJson } from "@/lib/api-http";
import { isIn, rbacQuery } from "@/lib/db";
import { catchUpThumbnails } from "@/lib/thumbnails";
import { listFolderAssignments, listFolders } from "@/lib/db-folders";
import { coversForReadableVersions } from "@/lib/directory-covers";
import { toSite } from "@/lib/metadata-model";
import { getSiteSharing } from "@/lib/main-link";
import { publicationPolicy } from "@/lib/publication-policy";
import { peopleTenants } from "@/lib/rbac-access";
import { resolveSession } from "@/lib/session";
import { canReadVersion } from "@/lib/share";
import { sitesInScope } from "@/lib/sharing/scopes";

/** A shared folder has no live iframes. Use a conventional thumbnail only when
 * its source version and the preview revision both still match the link. */
async function thumbnails(versions: ReadonlyMap<string, string>) {
  const rows = await rbacQuery(
    `SELECT s.slug, t.version_id, t.preview_revision FROM site_thumbnails t
     JOIN sites s ON s.id=t.site_id LEFT JOIN site_previews p ON p.site_id=t.site_id
     WHERE t.version_id ${isIn(1)} AND t.status='ready' AND t.preview_revision=COALESCE(p.revision,0)
       AND s.deleted_at IS NULL AND s.taken_down_at IS NULL`, [JSON.stringify([...versions.values()])]);
  const ready = new Map<string, string>();
  for (const row of rows) {
    const slug = String(row.slug), id = String(row.version_id), revision = Number(row.preview_revision);
    if (versions.get(slug) === id) ready.set(slug, revision > 0 ? id + ".p" + revision : id);
  }
  return ready;
}

/** A shared folder or collection as this visitor may see it. It never hints at artifacts they cannot open. */
export async function sharingCollection(request: Request, token: string) {
  const [scope] = await rbacQuery(
    `SELECT sc.owner_id,sc.folder_id,f.name,u.display_name,u.public_display_name FROM sharing_scopes sc JOIN users u ON u.id=sc.owner_id AND u.disabled_at IS NULL
       LEFT JOIN folders f ON f.id=sc.folder_id WHERE sc.token=$1 AND sc.enabled=1`,
    [token],
  );
  if (!scope) return { state: "unavailable", items: [] };
  const ownerId = String(scope.owner_id), folderId = scope.folder_id as string | null, session = await resolveSession(request);
  const folders = folderId ? [] : await listFolders(ownerId);
  const filed = new Map((folderId ? [] : await listFolderAssignments(ownerId)).map(entry => [entry.slug, entry.folderId]));
  const items: CollectionReader["items"] = [];
  const versions = new Map<string, string>();
  const tenants = await peopleTenants(session);
  let colleague = false;
  for (const row of await sitesInScope(rbacQuery, ownerId, folderId)) {
    const site = toSite(row), shown = await publicationPolicy.readerSite(request, site);
    if (!shown.currentVersionId || !await canReadVersion(request, site, shown.currentVersionId, session)) continue;
    versions.set(site.slug, shown.currentVersionId);
    colleague ||= tenants.has(site.tenantId);
    items.push({
      slug: site.slug, kind: shown.kind, folderId: folders.find(({ id }) => id === filed.get(site.slug))?.id ?? null, title: shown.title,
      tenantName: String(row.tenant_name), updatedAt: site.updatedAt, comments: (await getSiteSharing(site)).policy.comments,
    });
  }
  if (!items.length) return { state: session ? "empty" : "login", items };
  const [covers, ready] = await Promise.all([coversForReadableVersions(versions), thumbnails(versions)]);
  for (const item of items) {
    Object.assign(item, covers.get(item.slug));
    item.thumbnailVersion = ready.get(item.slug) ?? null;
  }
  if (items.some(item => item.kind !== "document" && !item.thumbnailVersion)) catchUpThumbnails();
  return {
    state: "ready", name: scope.name ?? "My entire collection", owner: colleague ? scope.display_name : scope.public_display_name, items,
    folders: folders.map(({ id, name }) => ({ id, name, count: items.filter(item => item.folderId === id).length })).filter(({ count }) => count > 0),
  };
}

export async function GET(request: Request, context: { params: Promise<{ token: string }> }): Promise<Response> {
  let response: Response;
  try {
    response = privateJson(await sharingCollection(request, (await context.params).token));
  } catch (error) {
    response = errorResponse(error);
    response.headers.set("cache-control", "private, no-store");
  }
  response.headers.set("vary", "Cookie, Authorization");
  return response;
}
