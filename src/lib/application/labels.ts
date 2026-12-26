import { z } from "zod";
import { json, errorResponse } from "@/lib/api-http";
import { EditForbiddenError } from "@/lib/auth";
import { requirePermission, requireVisiblePermission } from "@/lib/authz";
import { assertSessionCurrent } from "@/lib/authorized-commit";
import { toSite } from "@/lib/metadata-model";
import { publicationEffect } from "@/lib/publication-effect-context";
import { checkRateLimit } from "@/lib/ratelimit";
import { assertMutationOrigin } from "@/lib/request-auth";
import { canReadSite } from "@/lib/share";
import { refreshDerivedPreview, bumpDerivedPreview } from "@/lib/site-preview";
import { getSiteView } from "@/lib/sites";
import { setSiteTags, listTagGroups, getSiteTags } from "@/lib/tags";
import { TEMPLATE_PERMISSION, changesTemplateMark } from "@/lib/templates";
import { scheduleThumbnailForSite } from "@/lib/thumbnails";
import type { Site } from "@/lib/types";

const schema = z.object({ tags: z.string().max(200).array().max(100) });
const absent = () => json({ error: "site not found" }, 404);

function route(write: boolean, handle: (request: Request, site: Site) => Promise<Response>) {
  return async (request: Request, { params }: { params: Promise<{ slug: string }> }) => {
    try {
      if (write) checkRateLimit(request);
      const view = await getSiteView((await params).slug);
      return view ? await handle(request, view.site) : absent();
    } catch (error) { return errorResponse(error); }
  };
}

export const GET = route(false, async (request, site) => {
  if (!await canReadSite(request, site)) return absent();
  const [tags, groups] = await Promise.all([getSiteTags(site.id), listTagGroups()]);
  return json({ tags, groups });
});

export const PUT = route(true, async (request, site) => {
  const { viewer } = await requireVisiblePermission(request, site, "site.rename");
  await assertMutationOrigin(request, site);
  const { tags } = schema.parse(await request.json());
  const session = viewer.session ?? null;
  async function authorize(before: string[], after: string[]) {
    if (!changesTemplateMark(before, after)) return;
    try { await requirePermission(request, site, TEMPLATE_PERMISSION, session, false); }
    catch (error) {
      if (!(error instanceof EditForbiddenError)) throw error;
      throw new EditForbiddenError("Only the owner or an administrator can add or remove the type:template tag");
    }
  }
  const effect = publicationEffect.getStore();
  let schedule = false;
  const commit: Parameters<typeof setSiteTags>[5] = effect && (async (query, patch) => {
    await assertSessionCurrent(query, session);
    const [row] = await query("SELECT * FROM sites WHERE deleted_at IS NULL AND id=$1", [site.id]);
    if (!row) throw new EditForbiddenError("Site no longer exists");
    const current = toSite(row);
    await requirePermission(request, current, "site.rename", session, false);
    await effect.check(query, current.currentVersionId);
    schedule = await bumpDerivedPreview(site.id, query);
    await effect.record(query, patch);
  });
  const saved = await setSiteTags(site.id, tags, session?.userId ?? null, Date.now(), authorize, commit);
  if (!effect) await refreshDerivedPreview(site.id);
  if (schedule) await scheduleThumbnailForSite(site.id);
  return json(saved);
});
