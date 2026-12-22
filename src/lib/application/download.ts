import { PACKAGE_ORIGINAL } from "@reslope/contracts/package-contract";
import { errorResponse } from "@/lib/api-http";
import { checkRateLimit } from "@/lib/ratelimit";
import { ARCHIVE_TYPES } from "@/lib/reading/download";
import { exportSiteZip } from "@/lib/sites";
import { getDownloads } from "@/lib/storage";
import { GET as exportVersion } from "./export";
import { openExport, originalArchive, siteMissing, zippedVersion } from "./source-export";

/** Sends a version the way it was uploaded: the original archive, or a zip of its files. */
export async function GET(request: Request, context: { params: Promise<{ slug: string }> }): Promise<Response> {
  const query = new URL(request.url).searchParams;
  if (query.get("include_data") === "1") return exportVersion(request, context);
  try {
    checkRateLimit(request);
    const { slug } = await context.params;
    const opened = await openExport(request, slug, names => names.get("version") || names.get("v"));
    if (opened instanceof Response) return opened;
    const { site, version, audit } = opened;
    if (!version) return siteMissing();

    const archive = version.packageMeta?.archive;
    const original = archive && { name: archive.name, type: ARCHIVE_TYPES[archive.format] };
    // Storage that can sign links serves the bytes itself when the reader page asks for a link.
    const storage = getDownloads();
    let url: string | undefined;
    if (query.get("delivery") === "direct") {
      url = original ? await storage.downloadUrl?.(site.id, version.id, PACKAGE_ORIGINAL, original.name, original.type)
        : await storage.exportDownloadUrl?.(site.id, version.id, `${site.slug}-${version.id}.zip`, async () => {
          const zip = await exportSiteZip(slug, version.id);
          if (!zip) throw new Error("Export version is no longer available");
          return zip.bytes;
        });
    }
    const response = url ? Response.json({ url, expiresIn: 300 }, { headers: { "cache-control": "private, no-store", "x-artifact-version": version.id } })
      : original ? originalArchive(site, version, original) : await zippedVersion(site, version);
    if (response.ok) await audit();
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}
