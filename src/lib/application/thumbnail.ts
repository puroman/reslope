import { getSite } from "@/lib/db-sites";
import { publicationPolicy } from "@/lib/publication-policy";
import { canReadSite, canReadVersion } from "@/lib/share";
import { getSiteView } from "@/lib/sites";
import { thumbnailSnapshotIsCurrent } from "@/lib/thumbnail-snapshot";
import { catchUpThumbnails, readThumbnail } from "@/lib/thumbnails";
import type { Site } from "@/lib/types";

type Picture = NonNullable<Awaited<ReturnType<typeof readThumbnail>>>;

/** A fallback can be from a version the reader cannot open. Data captures also require
 * an unchanged snapshot and current permission after the image read. */
async function canReadPicture(request: Request, stored: Site, { dataDigest, dataSnapshot, sourceVersionId }: Picture): Promise<boolean> {
  if (!dataDigest || dataSnapshot === null) {
    return canReadVersion(request, await publicationPolicy.readerSite(request, stored), sourceVersionId);
  }
  const site = await getSite(stored.id);
  return site?.currentVersionId === sourceVersionId && await canReadSite(request, site) &&
    await canReadVersion(request, await publicationPolicy.readerSite(request, site), sourceVersionId) &&
    thumbnailSnapshotIsCurrent(site.id, sourceVersionId, dataDigest, dataSnapshot);
}

export async function GET(request: Request, context: { params: Promise<{ slug: string }> }): Promise<Response> {
  const missing = () => new Response(null, { status: 404, headers: { "cache-control": "no-store" } });
  try {
    const view = await getSiteView((await context.params).slug);
    if (!view || !await canReadSite(request, view.site)) return missing();
    const { site } = view, picture = await readThumbnail(site.id);
    if (!picture) {
      catchUpThumbnails(Date.now(), site.id);
      return missing();
    }
    if (!await canReadPicture(request, site, picture)) return missing();
    const query = new URL(request.url).searchParams;
    // A card may enter the viewport long after its listing was read. Never
    // substitute a newer image for an exact request, even for the author.
    if (query.get("exact") === "1" && query.get("v") !== picture.versionId) return missing();
    return new Response(picture.bytes as BodyInit, { headers: {
      "content-type": picture.contentType,
      // Access to the same version can change between requests.
      "cache-control": picture.dataCapture ? "private, no-store" : "private, no-cache",
      vary: "Cookie, Authorization, X-Artifact-Share",
      "x-thumbnail-version": picture.versionId,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    } });
  } catch (error) {
    console.error("[thumbnails] serve failed:", error);
    return new Response(null, { status: 500 });
  }
}
