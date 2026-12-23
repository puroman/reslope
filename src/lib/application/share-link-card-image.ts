import { getShareByTokenHash } from "@/lib/db-shares";
import { hashToken, isLive } from "@/lib/share";
import { shareTarget, thumbnailKeyFor } from "@/lib/share-card";
import { externalThumbnailCard } from "@/lib/share-card-image";

export async function GET(_request: Request, context: { params: Promise<{ token: string }> }): Promise<Response> {
  try {
    const { token } = await context.params;
    const share = await getShareByTokenHash(hashToken(token));
    if (!share || !isLive(share) || share.policy !== "public") return new Response(null, { status: 404 });
    const target = await shareTarget(share.siteId, share.versionId);
    const key = target ? await thumbnailKeyFor(target.site.id, target.version.id) : null;
    if (!target || !key) return new Response(null, { status: 404 });
    return await externalThumbnailCard(target.site.id, key);
  } catch (error) {
    console.error("[share-card] /v image failed:", error);
    return new Response(null, { status: 404 });
  }
}
