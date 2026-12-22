import { publicationPolicy } from "@/lib/publication-policy";
import { requestBase } from "@/lib/public-base";
import { anonymousRequest, thumbnailKeyFor, anonymousCanRead } from "@/lib/share-card";
import { externalThumbnailCard } from "@/lib/share-card-image";
import { getSiteView } from "@/lib/sites";

async function image(base: string, slug: string) {
  const result = await getSiteView(slug);
  if (!result) return;
  const visitor = anonymousRequest(base, "/s/" + slug);
  const site = await publicationPolicy.readerSite(visitor, result.site);
  const { id, currentVersionId: version } = site;
  if (site.takenDownAt || !version || !await anonymousCanRead(base, site, version)) return;
  const thumbnail = await thumbnailKeyFor(id, version);
  if (thumbnail) return externalThumbnailCard(id, thumbnail);
}

export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  try {
    const card = await image(requestBase(request), (await params).slug);
    if (card) return card;
  } catch (error) { console.error("[share-card] Could not serve the public image", error); }
  return new Response(null, { status: 404 });
}
