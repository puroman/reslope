import { PACKAGE_ORIGINAL, savedFile } from "@reslope/contracts/package-contract";
import { errorResponse, privateJson } from "@/lib/api-http";
import { checkRateLimit } from "@/lib/ratelimit";
import { versionStream } from "@/lib/package-processing";
import { ARCHIVE_TYPES, downloadHeaders } from "@/lib/reading/download";
import { exportSiteZip } from "@/lib/sites";
import { getDownloads } from "@/lib/storage";
import { GET as exportVersion } from "./export";
import { openExport, openReturnVisit, sentVersion, siteMissing } from "./source-export";

/** Sends a version the way it was uploaded: the original archive, or a zip of its files. With `file`, one file of a package. */
export async function GET(request: Request, context: { params: Promise<{ slug: string }> }): Promise<Response> {
  const query = new URL(request.url).searchParams;
  if (query.get("include_data") === "1") return exportVersion(request, context);
  try {
    checkRateLimit(request);
    const { slug } = await context.params;
    const named = query.get("version") || query.get("v"), asked = query.get("file");
    const reader = await openExport(request, slug, () => named);
    const visit = reader instanceof Response && asked !== null ? await openReturnVisit(request, slug, named) : null;
    const opened = visit ?? reader;
    if (opened instanceof Response) return opened;
    const { site, version, audit } = opened;
    if (!version) return siteMissing();

    const file = asked === null ? undefined : version.packageMeta?.files.find(({ path }) => path === savedFile(asked));
    if (asked !== null && !file) return privateJson({ error: "file not found" }, 404);
    const one = file && { name: file.path.split("/").pop()!, type: "application/octet-stream" };
    const archive = version.packageMeta?.archive;
    const original = archive && { name: archive.name, type: ARCHIVE_TYPES[archive.format] };
    // Storage that can sign links serves the bytes itself when the reader page asks for a link. A signed link would outlive a revoked one.
    const storage = getDownloads();
    let url: string | undefined;
    if (query.get("delivery") === "direct" && !visit) {
      url = one ? await storage.downloadUrl?.(site.id, version.id, file!.path, one.name, one.type)
        : original ? await storage.downloadUrl?.(site.id, version.id, PACKAGE_ORIGINAL, original.name, original.type)
        : await storage.exportDownloadUrl?.(site.id, version.id, `${site.slug}-${version.id}.zip`, async () => {
          const zip = await exportSiteZip(slug, version.id);
          if (!zip) throw new Error("Export version is no longer available");
          return zip.bytes;
        });
    }
    const response = url ? Response.json({ url, expiresIn: 300 }, { headers: { "cache-control": "private, no-store", "x-artifact-version": version.id } })
      : one ? new Response(versionStream(site.id, version.id, file!.path, file!.size), { headers: downloadHeaders({ ...one, versionId: version.id, size: file!.size }) })
      : await sentVersion(site, version);
    if (response.ok) await audit();
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}
