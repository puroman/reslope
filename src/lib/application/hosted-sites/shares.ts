// Public links and their pages on the share domain. Opening one there is the owner's decision for one exact version, just like a host name.
import { randomBytes } from "node:crypto";
import { assertOwnerMayLink } from "@/lib/guest";
import { config } from "@/lib/config";
import { createShare } from "@/lib/db-shares";
import { conflict, invalid, missing } from "@/lib/hosted-sites/errors";
import { bump, pinReview } from "@/lib/hosted-sites/publishing";
import { assertApproved } from "@/lib/hosted-sites/reviews";
import { afterLinkChange, closeShare, findShare, linkChanged, liveShares, openShare, shareName, shareOf, shownVersion, whyClosed } from "@/lib/hosted-sites/shares";
import { createId, toShareRow, type Row } from "@/lib/metadata-model";
import { getSiteSharing } from "@/lib/main-link";
import type { RbacQuery } from "@/lib/rbac-store";
import { createShareToken, hashToken } from "@/lib/share";
import { changeLink, newLinkTerms, revokeLinks, SharingRuleError } from "@/lib/sharing/links";
import { adopt, assertServable } from "@/lib/site-records";
import { followsRules } from "@/lib/hosted-site-reader";
import { typeOf, versionManifest, versionRules } from "@/lib/site-rules";
import { shareDomainReady, shareHost } from "@/lib/site-shares";
import type { ShareRow, Site } from "@/lib/types";
import { usedCapabilities } from "@reslope/contracts/capabilities";
import { openArtifact } from "./artifact";
import { admitNewSite, checkReputation } from "./cloud";
import { assertPublishable } from "./content";
import { handle, type Context } from "./context";

type Owned = Site & { ownerId: string };
const url = (path: string) => config.mainUrl + path;
const opened = (row: Row | undefined, now: number) => {
  if (!row) return null;
  const reasons = whyClosed(row, now), host = shareHost(String(row.id));
  return { share: String(row.id), hostname: host, url: `https://${host}/`, version: shownVersion(row), openedAt: Number(row.opted_at), serving: !reasons.length, offlineBecause: reasons };
};
const view = (link: ShareRow, row: Row | undefined, now: number) => ({
  link: link.id, main: false, label: link.label, url: link.token ? url("/v/" + link.token) : null, audience: "anyone", mode: link.mode, version: link.versionId, expiresAt: link.expiresAt ?? null, public: opened(row, now),
});

async function publicLink(q: RbacQuery, siteId: string, id: string): Promise<ShareRow> {
  const [row] = await q("SELECT * FROM site_shares WHERE id=$1 AND site_id=$2 AND revoked_at IS NULL", [id, siteId]);
  if (!row) throw missing("Link");
  const link = toShareRow(row);
  // Links for named people or behind a passcode belong to the person, and no token changes them.
  if (link.policy !== "public") throw conflict("not_public", "Only a link that anybody can open can be used here.");
  return link;
}
const asked = <T>(work: Promise<T>) => work.catch(error => { throw error instanceof SharingRuleError ? invalid("invalid_input", error.message) : error; });

/** What a page needs from the reader and does not have on its own host name. */
async function checkPage(context: Context, site: Owned, version: string): Promise<string[]> {
  const { q, caller, now } = context, [row] = await q("SELECT entry,capabilities,package_meta FROM versions WHERE id=$1 AND site_id=$2", [version, site.id]), entry = String(row?.entry ?? "");
  if (!row || row.package_meta || site.kind === "document" || !typeOf(entry).startsWith("text/html")) throw conflict("not_a_page", "Only an artifact that is an HTML page can be opened there. Other files stay in the app, which can show them.");
  const { files } = await versionManifest(site.id, version);
  if (followsRules(files, entry)) {
    const rules = await versionRules(site.id, version);
    await adopt(q, site, version, rules, Object.keys(rules.collections), { userId: caller!.userId!, credentialId: caller!.credentialId }, now);
    await assertServable(q, site.id, version);
    return [];
  }
  const capabilities = typeof row.capabilities === "string" ? JSON.parse(row.capabilities) : row.capabilities ?? {}, uses = usedCapabilities(capabilities);
  return uses.length ? [`The page uses ${uses.join(", ")} of the app. That works only in the reader, and not at this address.`] : [];
}

export const shareHandlers = {
  share_list: handle("share_list", {
    async run(context, { slug }) {
      const { q, now } = context, site = await openArtifact(context, slug, "drafts"), rows = await liveShares(q, site.id), { policy } = await getSiteSharing(site, q);
      const links = (await q("SELECT * FROM site_shares WHERE site_id=$1 AND policy='public' AND revoked_at IS NULL ORDER BY created_at,id", [site.id])).map(toShareRow);
      const main = { link: null, main: true, label: null, url: url("/s/" + site.slug), audience: policy.audience, mode: policy.comments ? "comment" : "view", version: site.officialVersionId ?? null, expiresAt: null, public: opened(rows.find(row => row.share_id == null), now) };
      return { domain: config.hostedSites!.share || null, links: [main, ...links.map(link => view(link, rows.find(row => row.share_id === link.id), now))] };
    },
  }),
  share_enable: handle("share_enable", {
    async prepare() {
      const { share } = config.hostedSites!;
      if (!share) throw conflict("share_domain_off", "This server has no share domain. Its operator can set RESLOPE_PUBLIC_SHARE_DOMAIN.");
      if (!await shareDomainReady()) throw conflict("share_domain_not_ready", `The server in front has no valid certificate for *.${share}. Until it has one, links open in the reader.`);
      await checkReputation(share);
    },
    async run(context, { slug, version, link: wanted }) {
      const { q, caller, now, record, notify } = context, site = await openArtifact(context, slug, "owner", { lock: true }), link = wanted ? await publicLink(q, site.id, wanted) : null;
      if (link) {
        if (!link.versionId) throw conflict("not_fixed", "The link follows the latest version. Fix it to one version first.");
        if (link.expiresAt && link.expiresAt <= now) throw conflict("expired", "The link has ended.");
      } else {
        if (!["public", "anyone"].includes((await getSiteSharing(site, q)).policy.audience) || site.draft) throw conflict("not_public", "Open the main link to everybody first.");
        if (!site.officialVersionId) throw conflict("no_official_version", "Publish a version first. Only the official version can be served.");
      }
      const shown = link?.versionId ?? site.officialVersionId!;
      if (shown !== version) throw conflict("version_mismatch", "The link shows another version now. Look at it and name it.", { version: shown });
      await pinReview(q, site.id);
      await assertApproved(q, site.id, "version:" + version);
      await admitNewSite(q, site, version, now);
      const warnings = await checkPage(context, site, version), before = await shareOf(q, site.id, link?.id ?? null);
      if (before && !whyClosed(before, now).length) return { share: opened(before, now), warnings };
      // An earlier one that no longer serves ends here, so that its address never shows what was approved now.
      if (before) await closeShare(q, site.id, String(before.id), "replaced", now);
      const name = shareName(randomBytes(17));
      await openShare(q, { name, siteId: site.id, link: link?.id ?? null, version }, { userId: caller!.userId!, credentialId: caller!.credentialId }, now);
      await record({ site, target: shareHost(name), after: { version, link: link?.id ?? null } });
      await notify(site.ownerId, `A link of "${site.title}" is open at https://${shareHost(name)}/ now, without the sandbox of the app.`, site.id);
      return { share: opened(await findShare(q, name), now), warnings };
    },
  }),
  share_disable: handle("share_disable", {
    async run(context, { slug, share }) {
      const { q, now, record, notify } = context, name = share.toLowerCase().split(".")[0], site = await openArtifact(context, slug, "publish", { lock: true }), before = await findShare(q, name);
      if (before?.site_id !== site.id) throw missing("Share");
      await closeShare(q, site.id, name, "switched_off", now);
      if (before.revoked_at == null) {
        await record({ site, target: shareHost(name), before: { version: shownVersion(before) }, after: null });
        await notify(site.ownerId, `https://${shareHost(name)}/ of "${site.title}" is offline. Its link opens the reader again.`, site.id);
      }
      return { share: name, closed: true };
    },
  }),
  link_create: handle("link_create", {
    async run(context, { slug, version, ...terms }) {
      const { q, caller, now, record, notify } = context, site = await openArtifact(context, slug, "publish", { lock: true });
      await assertPublishable(context, site, version);
      const { passcode: _, ...checked } = await asked(newLinkTerms(q, site.id, { ...terms, policy: "public", versionId: version }, { now, assertMayOffer: policy => assertOwnerMayLink(q, site, policy) })), token = createShareToken();
      const made = await createShare({ ...checked, id: createId("shr"), siteId: site.id, token, tokenHash: hashToken(token), source: "manual", createdBy: caller!.userId, createdAnonId: null });
      await record({ site, target: made.id, after: { version, mode: made.mode, expiresAt: made.expiresAt ?? null } });
      await notify(site.ownerId, `A public link to one version of "${site.title}" was created.`, site.id);
      return { link: view({ ...made, token } as ShareRow, undefined, now) };
    },
  }),
  link_update: handle("link_update", {
    async run(context, { slug, link: id, version, ...terms }) {
      const { q, caller, now, record } = context, site = await openArtifact(context, slug, "publish", { lock: true }), before = await publicLink(q, site.id, id);
      if (version && version !== before.versionId) await assertPublishable(context, site, version);
      const { share } = await asked(changeLink(q, before, { ...terms, ...(version && { versionId: version }) }, { now, by: caller!.userId, assertMayOffer: policy => assertOwnerMayLink(q, site, policy) }));
      await afterLinkChange(q, before, share, now);
      await record({ site, target: id, before: { version: before.versionId, mode: before.mode }, after: { version: share.versionId, mode: share.mode, expiresAt: share.expiresAt } });
      return { link: view(share, await shareOf(q, site.id, id), now) };
    },
  }),
  link_revoke: handle("link_revoke", {
    async run(context, { slug, link: id }) {
      const { q, now, record } = context, site = await openArtifact(context, slug, "publish", { lock: true }), before = await publicLink(q, site.id, id);
      await revokeLinks(q, site.id, now, id);
      await linkChanged(q, site.id, id, "link_revoked", now);
      await bump(q, site.id);
      await record({ site, target: id, before: { version: before.versionId }, after: null });
      return { link: id, revoked: true };
    },
  }),
};
