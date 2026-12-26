import { z } from "zod";
import { errorResponse, json } from "../api-http";
import { apiAuditContext } from "../audit";
import { requireVisiblePermission } from "../authz";
import { checkRateLimit } from "../ratelimit";
import { assertMutationOrigin } from "../request-auth";
import { getSiteView, rollbackTo, siteUrl } from "../sites";
import { versionCapabilities } from "../version-capabilities";

const input = z.object({ versionId: z.string() });
const MISSING = "site or version not found";
const missing = () => json({ error: MISSING }, 404);

async function restore(request: Request, params: Promise<{ slug: string }>) {
  checkRateLimit(request);
  const { slug } = await params;
  const site = (await getSiteView(slug))?.site;
  if (!site) return missing();
  const permission = await requireVisiblePermission(request, site, "site.version.rollback", MISSING);
  await assertMutationOrigin(request, site);
  const target = input.parse(await request.json());
  const saved = await rollbackTo(slug, target.versionId, apiAuditContext(request, permission.actor));
  if (!saved) return missing();
  const { version, site: { slug: name } } = saved;
  return json({ slug: name, url: siteUrl(name), versionId: version.id, version, ...versionCapabilities(version.capabilities) });
}

export const POST = (request: Request, { params }: { params: Promise<{ slug: string }> }) => restore(request, params).catch(errorResponse);
