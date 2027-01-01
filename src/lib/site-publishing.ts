// The gate in front of every older path that can change what a site shows: official versions, main links, restores and copies.
import { forbidden, SiteError } from "@/lib/hosted-sites/errors";
import { bump, carryOfficial, isActivated, isApproved, liveHosts, readState, setState, type By } from "@/lib/hosted-sites/publishing";
import type { RbacQuery } from "@/lib/rbac-store";
import { assertServable } from "@/lib/site-records";
import { assertPublisher, type Credential } from "@/lib/site-rights";
import { applyCanonical, versionRules } from "@/lib/site-rules";
import type { Site } from "@/lib/types";

/** Refuses a change of the live content by anybody without the permission `site.publish`. For an artifact that is not activated nothing changes. */
export async function assertMayPublish(q: RbacQuery, site: Site, session: Credential | null, versionId?: string | null): Promise<void> {
  const { activated, requireReview } = await readState(q, site.id);
  if (!activated) return;
  const refuse = (message: string, details = {}) => { throw forbidden("site_publish_required", message, { scope: "sites:publish", ...details }); };
  if (!session) return refuse("Sign in to publish. This artifact is served on its own address.");
  await assertPublisher(q, site, session, await liveHosts(q, site.id));
  // Visitors see it from the next request on, so it has to work now.
  if (versionId) await assertServable(q, site.id, versionId);
  if (versionId && requireReview && !await isApproved(q, site.id, "version:" + versionId)) {
    throw forbidden("review_required", "This site needs an approval of the exact version before it can be published.", { version: versionId });
  }
}

/** The same as a question, for a change that another folder or setting causes. */
const allowed = (q: RbacQuery, site: Site, session: Credential | null) =>
  assertMayPublish(q, site, session, site.officialVersionId).then(() => true, error => { if (error instanceof SiteError) return false; throw error; });

export const publisher = (session: Credential | null): By => ({ userId: session?.userId ?? null, credentialId: session?.id ?? null });

/** After the official version moved: the host names that are on go with it. Whoever moved it was checked before. */
export async function followOfficial(q: RbacQuery, site: Site, before: string | null, session: Credential | null, now: number) {
  if (!await isActivated(q, site.id)) return;
  await carryOfficial(q, site, before, publisher(session), now);
  if (site.officialVersionId) await applyCanonical(q, site.id, await versionRules(site.id, site.officialVersionId));
}

const open = (audience: string) => audience === "public" || audience === "anyone";
/**
 * A link that opens by hand needs the permission to publish. One that opens because of a folder or a default opens in the app, and the site
 * itself stays offline until somebody with the permission opens it. Closing never needs anything.
 */
export async function mainLinkChanged(q: RbacQuery, site: Site, link: { before: string; audience: string; followed: boolean }, session: Credential | null) {
  const { activated, held } = await readState(q, site.id);
  if (!activated) return;
  if (open(link.audience) && (held || !open(link.before))) {
    if (!link.followed) await assertMayPublish(q, site, session, site.officialVersionId);
    await setState(q, site.id, "held", link.followed && !await allowed(q, site, session));
  }
  await bump(q, site.id);
}
