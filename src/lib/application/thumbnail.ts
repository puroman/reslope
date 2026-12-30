import { getSite } from "@/lib/db-sites";
import { publicationPolicy } from "@/lib/publication-policy";
import { canReadSite, canReadVersion, shareTokenFromRequest } from "@/lib/share";
import { getSiteView } from "@/lib/sites";
import { thumbnailSnapshotIsCurrent } from "@/lib/thumbnail-snapshot";
import { catchUpThumbnails, readThumbnail } from "@/lib/thumbnails";
import type { Site } from "@/lib/types";

type Picture = NonNullable<Awaited<ReturnType<typeof readThumbnail>>>;

/** One picture is kept per artifact, so a link to another version must not receive it. */
async function linkCoversPicture(request: Request, stored: Site, picture: Picture): Promise<boolean> {
  const site = await publicationPolicy.readerSite(request, stored);
  return await canReadVersion(request, site, site.currentVersionId) || canReadVersion(request, site, picture.sourceVersionId);
}

/** A picture that shows shared data is good only while that data and this reader's access are unchanged. */
async function dataStillCurrent(request: Request, siteId: string, { dataDigest, dataSnapshot, sourceVersionId }: Picture): Promise<boolean> {
  if (!dataDigest || dataSnapshot === null) return true;
  const site = await getSite(siteId);
  return site?.currentVersionId === sourceVersionId && await canReadSite(request, site) &&
    await canReadVersion(request, await publicationPolicy.readerSite(request, site), sourceVersionId) &&
    thumbnailSnapshotIsCurrent(siteId, sourceVersionId, dataDigest, dataSnapshot);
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
    if (shareTokenFromRequest(request) && !await linkCoversPicture(request, site, picture)) return missing();
    if (!await dataStillCurrent(request, site.id, picture)) return missing();
    const query = new URL(request.url).searchParams;
    const named = query.get("v") === picture.versionId;
    // A card may enter the viewport long after its listing was read. Never
    // substitute a newer image for an exact request, even for the author.
    if (!named && query.get("exact") === "1") return missing();
    return new Response(picture.bytes as BodyInit, { headers: {
      "content-type": picture.contentType,
      "cache-control": picture.dataCapture ? "private, no-store" : named ? "private, max-age=31536000, immutable" : "private, no-cache",
      "x-thumbnail-version": picture.versionId,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    } });
  } catch (error) {
    console.error("[thumbnails] serve failed:", error);
    return new Response(null, { status: 500 });
  }
}
