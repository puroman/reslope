import { composeCardImage, CARD_IMAGE_HEADERS, externalThumbnailCard } from "@/lib/share-card-image";
import { anonymousCanRead, thumbnailKeyFor } from "@/lib/share-card";
import { slackConfigured, unfurlableView, verifyCardImage } from "@/lib/slack-unfurl";

export async function GET(request: Request, context: { params: Promise<{ slug: string }> }): Promise<Response> {
  try {
    const { slug } = await context.params;
    const { origin, searchParams: query } = new URL(request.url);
    const selected = query.get("v") ?? undefined;
    if (!slackConfigured() || !verifyCardImage(slug, query)) return new Response(null, { status: 404 });
    const view = await unfurlableView(slug);
    if (!view) return new Response(null, { status: 404 });
    if (selected && (!view.open || selected !== view.site.officialVersionId ||
      !(await anonymousCanRead(origin, view.site, selected)))) return new Response(null, { status: 404 });
    const key = await thumbnailKeyFor(view.site.id, selected || view.version.id);
    const card = key ? await externalThumbnailCard(view.site.id, key) : null;
    return card?.ok ? card : new Response(new Uint8Array(await composeCardImage()), { headers: CARD_IMAGE_HEADERS });
  } catch (error) {
    console.error("[slack] card image failed:", error);
    return new Response(null, { status: 404 });
  }
}
