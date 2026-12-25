import { privateJson } from "@/lib/api-http";
import { getVersion } from "@/lib/db-sites";
import { publicationPolicy } from "@/lib/publication-policy";
import { resolveSession } from "@/lib/session";
import { canReadSite, canReadVersion, couldReadSite, requestShareAccess } from "@/lib/share";
import { getSiteView } from "@/lib/sites";
import type { Site } from "@/lib/types";

interface ReadOptions {
  audit?: boolean;
  /** Also accept `version` as a name for the `version_id` parameter. */
  versionAlias?: boolean;
  /** Tell a reader page why a version did not open. Other callers get null. */
  browserReader?: boolean;
}

/** The artifact and version this request may read: the one it names, its link's, or the current one. */
export async function getReadableView(request: Request, slug: string, { audit = true, versionAlias = false, browserReader = false }: ReadOptions = {}) {
  const view = await getSiteView(slug);
  if (!view) return null;
  const site = await publicationPolicy.readerSite(request, view.site), session = await resolveSession(request);
  if (!await canReadSite(request, site, session, audit)) {
    if (site.takenDownAt && !await couldReadSite(request, site, session)) return null;
    return { site, version: view.version, readable: false as const };
  }

  const query = new URL(request.url).searchParams;
  const asked = query.get("version_id") ?? (versionAlias ? query.get("version") : null);
  const versionId = asked ?? (await requestShareAccess(request, site, session))?.versionId ?? site.currentVersionId;
  const allowed = await canReadVersion(request, site, versionId, session);
  if (!allowed && !browserReader) return null;
  const version = versionId === view.version.id ? view.version : await getVersion(versionId), missing = version?.siteId !== site.id;
  if (!allowed) return { site, version: view.version, readable: false as const, versionMissing: missing };
  return missing ? null : { site, version, session, readable: true as const };
}

/** The answer to someone whose view is missing or not readable. */
export const refuseView = (view: { site: Site } | null) => view?.site.takenDownAt
  ? privateJson({ error: "This site has been taken down by an administrator", code: "taken_down" }, 410)
  : privateJson({ error: "site not found" }, 404);
