import { z } from "zod";
import { errorResponse, json } from "@/lib/api-http";
import { withPermissionCommit } from "@/lib/authorized-commit";
import { requireVisiblePermission } from "@/lib/authz";
import { publicationEffect } from "@/lib/publication-effect-context";
import { checkRateLimit } from "@/lib/ratelimit";
import { assertMutationOrigin } from "@/lib/request-auth";
import { scheduleContentIndex } from "@/lib/retrieval/content-index";
import { canReadSite } from "@/lib/share";
import { getDescription, setDescription } from "@/lib/site-details";
import { bumpDerivedPreview, refreshDerivedPreview } from "@/lib/site-preview";
import { getSiteView } from "@/lib/sites";
import { scheduleThumbnailForSite } from "@/lib/thumbnails";

type Context = { params: Promise<{ slug: string }> };
type Effect = NonNullable<ReturnType<typeof publicationEffect.getStore>>;

const descriptionBody = z.strictObject({ description: z.string().max(2000) });
const notFound = () => json({ error: "site not found" }, 404);

export async function GET(request: Request, context: Context): Promise<Response> {
  try {
    const site = (await getSiteView((await context.params).slug))?.site;
    if (!site || !await canReadSite(request, site)) return notFound();
    return json({ description: await getDescription(site.id) });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Saves the description of a publication together with the note that it was applied, so a retry skips it. */
async function describePublication(request: Request, siteId: string, description: string, effect: Effect) {
  const { saved, thumbnail } = await withPermissionCommit(request, siteId, "site.rename", async (q, site, session) => {
    await effect.check(q, site.currentVersionId);
    const written = { description: await setDescription(site.id, description, session?.userId ?? null, q) };
    const stale = await bumpDerivedPreview(site.id, q);
    await effect.record(q, written);
    return { saved: written, thumbnail: stale };
  }, { lockSite: true });
  scheduleContentIndex(siteId, "metadata");
  if (thumbnail) await scheduleThumbnailForSite(siteId);
  return saved;
}

export async function PUT(request: Request, context: Context): Promise<Response> {
  try {
    checkRateLimit(request);
    const site = (await getSiteView((await context.params).slug))?.site;
    if (!site) return notFound();
    const { viewer } = await requireVisiblePermission(request, site, "site.rename");
    await assertMutationOrigin(request, site);
    const { description } = descriptionBody.parse(await request.json());
    const effect = publicationEffect.getStore();
    if (effect) return json(await describePublication(request, site.id, description, effect));
    const stored = await setDescription(site.id, description, viewer.session?.userId ?? null);
    await refreshDerivedPreview(site.id);
    return json({ description: stored });
  } catch (error) {
    return errorResponse(error);
  }
}
