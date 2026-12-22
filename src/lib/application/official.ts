import { z } from "zod";
import { errorResponse, json } from "../api-http";
import { projectStatus } from "../artifact-status";
import { apiAuditContext } from "../audit";
import { describePermissions, requireVisiblePermission } from "../authz";
import { getUser } from "../db-accounts";
import { setOfficialVersion } from "../official-version";
import { checkRateLimit } from "../ratelimit";
import { assertMutationOrigin } from "../request-auth";
import { resolveSession } from "../session";
import { canReadSite, readableVersionFilter } from "../share";
import { getSiteView, listVersions } from "../sites";
import type { Site } from "../types";

const change = z.object({ versionId: z.string().min(1).optional(), expectedRevision: z.number().int().nonnegative().optional() });
type Context = { params: Promise<{ slug: string }> };
const missing = () => json({ error: "site not found" }, 404);

function action(method: "read" | "set" | "clear") {
  return async (request: Request, { params }: Context) => {
    try {
      checkRateLimit(request);
      const { slug } = await params;
      const site = (await getSiteView(slug))?.site;
      if (!site) return missing();
      if (method === "read") return await details(request, site, slug);
      const access = await requireVisiblePermission(request, site, "site.version.official.manage");
      await assertMutationOrigin(request, site);
      const body = change.parse(JSON.parse(await request.text() || "{}"));
      const next = method === "clear" ? null : body.versionId;
      if (next === undefined) return json({ error: "versionId is required" }, 400);
      const audit = apiAuditContext(request, access.actor);
      const updated = await setOfficialVersion(site.id, next, audit, body.expectedRevision);
      return json({ slug, currentVersionId: updated.currentVersionId, officialVersionId: updated.officialVersionId,
        officialRevision: updated.officialRevision, officialSetAt: updated.officialSetAt, previousOfficialVersionId: updated.previousOfficialVersionId });
    } catch (cause) { return errorResponse(cause); }
  };
}

async function details(request: Request, site: Site, slug: string) {
  if (!await canReadSite(request, site)) return missing();
  const history = await listVersions(slug);
  const accepts = await readableVersionFilter(request, site);
  const versions = (history ?? []).flatMap(({ id, number, current, official }) =>
    accepts(id) ? [{ id, number, current, official }] : []);
  const { canManageSharing: canManage, canManageLifecycle } = await describePermissions(request, site);
  const author = canManage && site.officialSetBy ? await getUser(site.officialSetBy) : null;
  const status = await projectStatus(request, site, await resolveSession(request), undefined, canManageLifecycle);
  const selected = versions.find(row => row.official);
  return json({ status, officialSetByName: canManage ? author?.displayName ?? null : undefined, versions,
    officialVersionId: selected?.id ?? null, currentVersionId: versions.find(row => row.current)?.id ?? null,
    officialRevision: canManage ? site.officialRevision : undefined, officialSetAt: selected ? site.officialSetAt : null, canManage });
}

export const GET = action("read"), PUT = action("set"), DELETE = action("clear");
