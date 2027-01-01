import { errorResponse, privateJson } from "@/lib/api-http";
import { contentFiles } from "@/lib/application/hosted-sites/transfer";
import { config } from "@/lib/config";
import { prepareArtifactDataZip } from "@/lib/artifact-data-zip";
import { requirePermission } from "@/lib/authz";
import { rbacTransaction } from "@/lib/db";
import { checkRateLimit } from "@/lib/ratelimit";
import { downloadHeaders } from "@/lib/reading/download";
import { getReadableView } from "@/lib/read-view";
import { canReadVersion } from "@/lib/share";
import { getStorage } from "@/lib/storage";
import type { Session, Site, Version } from "@/lib/types";
import { versionCapabilities } from "@/lib/version-capabilities";
import { prepareArtifactDataExport, respondArtifactDataError } from "./artifact-data";
import { openExport, originalArchive, versionMissing, zippedVersion, type ExportedVersion } from "./source-export";

const zip = (slug: string, version: Version) => ({ name: `${slug}-${version.id}.zip`, type: "application/zip" });

/** The files of a version together with the live data its viewers share. */
async function exportWithData(
  request: Request, slug: string, site: Site, version: Version, session: Session | null, audit: ExportedVersion["audit"],
): Promise<Response> {
  await requirePermission(request, site, "site.source.export", session, false);
  const pack = await prepareArtifactDataZip(site.id, version);
  let data: Awaited<ReturnType<typeof prepareArtifactDataExport>>;
  try {
    data = await prepareArtifactDataExport(request, site.id, { versionId: version.id, includeSelf: false });
  } catch (error) {
    return respondArtifactDataError(error);
  }
  // Reading the data takes time, and access can end meanwhile.
  const latest = await getReadableView(request, slug, { audit: false });
  if (!latest?.readable || latest.site.id !== site.id) return privateJson({ error: "site not found" }, 404);
  const { viewer } = await requirePermission(request, latest.site, "site.source.export", undefined, false);
  if (!await canReadVersion(request, latest.site, version.id, viewer.session)) return privateJson({ error: "version not accessible" }, 404);
  const response = new Response(pack(data.bytes, config.hostedSites ? await contentFiles(site) : []), {
    headers: { ...downloadHeaders({ ...zip(slug, version), versionId: version.id }), "x-content-type-options": "nosniff" },
  });
  await rbacTransaction(async q => {
    await data.audit(q);
    await audit(q);
  });
  return response;
}

/** Sends a version as a zip that can be posted back as a new one. `x-artifact-version` names it. */
export async function GET(request: Request, context: { params: Promise<{ slug: string }> }): Promise<Response> {
  try {
    checkRateLimit(request);
    const { slug } = await context.params;
    const opened = await openExport(request, slug, names => names.get("version_id") || names.get("version") || names.get("v"));
    if (opened instanceof Response) return opened;
    const { site, session, version, audit } = opened;
    if (!version) return versionMissing();
    const query = new URL(request.url).searchParams, manifest = query.get("manifest") === "1";
    if (query.get("include_data") === "1") {
      if (manifest) return privateJson({ error: "include_data requires a ZIP export", code: "invalid_argument" }, 400);
      return await exportWithData(request, slug, site, version, session, audit);
    }
    await audit();
    if (manifest) {
      const files = version.packageMeta?.files.map(file => file.path) ?? await getStorage().list(site.id, version.id);
      return privateJson({ slug, versionId: version.id, files, ...versionCapabilities(version.capabilities) });
    }
    return version.packageMeta?.archive?.format === "zip"
      ? originalArchive(site, version, zip(slug, version)) : await zippedVersion(site, version);
  } catch (error) {
    return errorResponse(error);
  }
}
