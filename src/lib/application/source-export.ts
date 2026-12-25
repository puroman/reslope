import { PACKAGE_ORIGINAL } from "@reslope/contracts/package-contract";
import { json } from "@/lib/api-http";
import { rbacQuery } from "@/lib/db";
import { getVersion } from "@/lib/db-sites";
import { managementReason } from "@/lib/management-reason";
import { versionStream } from "@/lib/package-processing";
import type { RbacQuery } from "@/lib/rbac-store";
import { managementRole, recordRbacAudit } from "@/lib/rbac-access";
import { ARCHIVE_TYPES, downloadHeaders, type Download } from "@/lib/reading/download";
import { getReadableView } from "@/lib/read-view";
import { canReadVersion } from "@/lib/share";
import { exportSiteZip } from "@/lib/sites";
import { auditor } from "@/lib/token-powers";
import type { Session, Site, Version } from "@/lib/types";

export const siteMissing = () => json({ error: "site not found" }, 404);
export const versionMissing = () => json({ error: "version not accessible" }, 404);

export interface ExportedVersion {
  site: Site;
  session: Session | null;
  /** Null when the caller may read it but this site has no such version. */
  version: Version | null;
  /** Records the export of a manager who opened someone else's artifact and gave a reason. */
  audit(q?: RbacQuery): Promise<void>;
}

/** The version a download names, or the answer for a caller who may not read it. */
export async function openExport(request: Request, slug: string, names: (query: URLSearchParams) => string | null): Promise<ExportedVersion | Response> {
  const view = await getReadableView(request, slug, { audit: false });
  if (view && !view.readable && view.site.takenDownAt) return json({ error: "This site has been taken down by an administrator", code: "taken_down" }, 410);
  if (!view?.readable) return siteMissing();
  const { site, session } = view;
  const versionId = names(new URL(request.url).searchParams) || view.version.id;
  if (!await canReadVersion(request, site, versionId, session)) return versionMissing();
  const version = await getVersion(versionId);
  return {
    site, session, version: version?.siteId === site.id ? version : null,
    async audit(q = rbacQuery) {
      const reason = managementReason(request);
      if (!reason || !await managementRole(request, site, session)) return;
      await recordRbacAudit(q, site.tenantId, auditor(session), "site.source.export", site.id, reason);
    },
  };
}

/** The archive a package was uploaded as, byte for byte. */
export function originalArchive(site: Site, { id, packageMeta }: Version, download: Pick<Download, "name" | "type">): Response {
  const { size } = packageMeta!.archive!;
  return new Response(versionStream(site.id, id, PACKAGE_ORIGINAL, size), { headers: downloadHeaders({ ...download, versionId: id, size }) });
}

/** A version the way it was uploaded: the original archive, or a zip of its files. */
export async function sentVersion(site: Site, version: Version): Promise<Response> {
  const archive = version.packageMeta?.archive;
  return archive ? originalArchive(site, version, { name: archive.name, type: ARCHIVE_TYPES[archive.format] }) : zippedVersion(site, version);
}

export async function zippedVersion(site: Site, version: Version): Promise<Response> {
  const zip = await exportSiteZip(site.slug, version.id);
  if (!zip) return siteMissing();
  return new Response(Buffer.from(zip.bytes), {
    headers: downloadHeaders({ name: zip.filename, type: "application/zip", versionId: zip.versionId, cache: "no-store" }),
  });
}
