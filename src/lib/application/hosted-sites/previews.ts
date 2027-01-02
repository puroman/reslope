// Private previews of drafts. Every read asks again whether the preview still holds and whether its person may still see the drafts.
import { sameSite, type RecordQuery } from "@reslope/contracts/hosted-sites";
import { recordQuery } from "@reslope/contracts/site-records";
import { sessionIsCurrent } from "@/lib/authorized-commit";
import { config } from "@/lib/config";
import { secret, sha256hex } from "@/lib/crypto";
import { rbacQuery } from "@/lib/db";
import { conflict, missing } from "@/lib/hosted-sites/errors";
import { listDomains } from "@/lib/hosted-sites/domains";
import { liveGrant } from "@/lib/hosted-sites/grants";
import { endPreview, insertPreview, livePreviews, previewById, previewBySession, shownIn, openLink, type Preview } from "@/lib/hosted-sites/previews";
import { readIcon } from "@/lib/hosted-sites/icons";
import { revisionOf } from "@/lib/hosted-sites/records";
import { siteIcon } from "@/lib/hosted-site-reader";
import { createId, toSite } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import { tenantActive } from "@/lib/rbac-access";
import { versionExists } from "@/lib/site-content";
import { pluginsNamed } from "@/lib/site-plugins";
import { readFile, readObject, readRecords } from "@/lib/site-reading";
import { GRANT_SESSION, roleOf } from "@/lib/site-rights";
import { inThread, typeOf, versionManifest, versionRules } from "@/lib/site-rules";
import { holds, openArtifact } from "./artifact";
import { handle } from "./context";

/** A link is for now. Another one is a request away. */
const LINK = 10 * 60_000;
export const READER = "/api/site-previews";

/** The domain of previews, while it shares nothing with the app, with shares or with any site. */
async function previewDomain(q: RbacQuery): Promise<string | null> {
  const { preview, previewsEnabled } = config.hostedSites!;
  if (!preview || !previewsEnabled) return null;
  return (await listDomains(q)).some(({ pattern }) => sameSite(pattern.replace(/^\*\./, ""), preview)) ? null : preview;
}

/** Whether the one who made it may still read the drafts, with the same credential. */
async function holdsStill(q: RbacQuery, { siteId, userId, credentialId }: Preview, now: number) {
  const [row] = await q("SELECT * FROM sites WHERE id=$1 AND deleted_at IS NULL AND taken_down_at IS NULL", [siteId]), site = row && toSite(row);
  if (!site || !await tenantActive(site.tenantId) || !await holds(await roleOf(site, userId), "drafts")) return false;
  if (!credentialId.startsWith(GRANT_SESSION)) return sessionIsCurrent(q, { id: credentialId, userId });
  const grant = await liveGrant(q, credentialId.slice(GRANT_SESSION.length), now);
  return !!grant && grant.artifacts.includes(siteId) && grant.scopes.some(scope => scope === "sites:preview" || scope === "sites:write");
}

/** What one preview may read, and nothing of any other site. */
const contents = ({ siteId, version, choice }: Preview) => ({
  site: siteId, version,
  async manifest() {
    const [row] = await rbacQuery("SELECT created_at FROM versions WHERE id=$1 AND site_id=$2", [version, siteId]);
    const icon = (await readIcon(rbacQuery, siteId))?.hash;
    return { ...await versionManifest(siteId, version), createdAt: new Date(Number(row?.created_at ?? choice.at)).toISOString(), ...(icon && { icon }) };
  },
  icon: () => siteIcon(siteId, version),
  file: (path: string, range?: string | null) => readFile(siteId, version, path, range),
  media: (path: string, range?: string | null) => readObject(siteId, path, range, true),
  records: (query: RecordQuery) => readRecords(siteId, version, query, { shown: shownIn(choice) }),
});
export type DraftContents = ReturnType<typeof contents>;

export const draftPreviews = {
  /** Uses the link up and returns the secret of the session. */
  async open(host: string | null, link: string, now = Date.now()): Promise<{ session: string; expiresAt: number } | null> {
    if (host && !await previewDomain(rbacQuery)) return null;
    const session = secret(32), preview = await openLink(rbacQuery, host, sha256hex(link), sha256hex(session), now);
    return preview && await holdsStill(rbacQuery, preview, now) ? { session, expiresAt: preview.expiresAt } : null;
  },
  async read(host: string | null, session: string, now = Date.now()): Promise<DraftContents | null> {
    const preview = await previewBySession(rbacQuery, host, sha256hex(session), now);
    return preview && await holdsStill(rbacQuery, preview, now) ? contents(preview) : null;
  },
};

/** One page as the site would answer it. `base` is where it stands in the sandbox of the app. */
export async function draftPage(drafts: DraftContents, target: string, base?: string) {
  const rules = await versionRules(drafts.site, drafts.version), manifest = await drafts.manifest(), { app } = config.hostedSites!;
  return inThread(drafts.site, "page", { key: `${drafts.site}/${drafts.version}`, visit: { target, app, host: rules.site.canonicalHost ?? app, noindex: true, preview: true, base, icon: manifest.icon } }, {
    manifest: async () => manifest, file: async path => (await drafts.file(path))?.bytes ?? null, records: query => drafts.records(recordQuery.parse(query)), plugins: pluginsNamed,
  });
}

const view = ({ id, host, version, choice, createdAt, linkUntil, expiresAt, opened, credentialId }: Preview) =>
  ({ id, view: host ? "page" : "reader", version, drafts: choice.drafts, revisions: choice.records, createdAt, linkUntil, expiresAt, opened, credentialId });

export const previewHandlers = {
  preview_create: handle("preview_create", {
    async run(context, { slug, version: named, drafts, revisions, view: wanted, minutes }) {
      const { q, caller, now, base, record } = context, site = await openArtifact(context, slug, "drafts"), version = named ?? site.currentVersionId, domain = await previewDomain(q);
      if (wanted === "page" && !domain) throw conflict("no_preview_domain", "This server has no domain for previews, or it conflicts with another one. Use the reader, or ask its operator to set RESLOPE_SITES_PREVIEW_DOMAIN.");
      if (!await versionExists(site.id, version, q)) throw missing("Version");
      // Rules that cannot be used are told here and not on an empty page.
      await versionRules(site.id, version);
      const records: Record<string, string> = {};
      for (const { collection, record: id, revision } of revisions) records[`${collection}/${id}`] = (await revisionOf(q, { siteId: site.id, collection, id }, revision)).id;
      const link = secret(32), host = domain && wanted !== "reader" ? `${Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("hex")}.${domain}` : null, expiresAt = now + minutes * 60_000;
      const preview: Preview = { id: createId("prv"), host, siteId: site.id, version, choice: { drafts, at: now, records }, userId: caller!.userId!, credentialId: caller!.credentialId, createdAt: now, linkUntil: Math.min(now + LINK, expiresAt), expiresAt, opened: false };
      await insertPreview(q, preview, sha256hex(link));
      await record({ site, target: preview.id, after: { version, view: host ? "page" : "reader", expiresAt } });
      return { preview: view(preview), url: host ? `https://${host}/_preview/${link}` : `${base}${READER}/open/${link}` };
    },
  }),
  preview_list: handle("preview_list", {
    async run({ q, caller, now }, { slug }) {
      const site = await openArtifact({ q, caller }, slug, "drafts"), all = await livePreviews(q, site.id, now);
      return { previews: all.filter(preview => preview.userId === caller!.userId || site.ownerId === caller!.userId).map(view) };
    },
  }),
  preview_page: handle("preview_page", {
    async run({ q, caller, now }, { slug, preview: id, path }) {
      const site = await openArtifact({ q, caller }, slug, "drafts"), preview = await previewById(q, site.id, id, now);
      if (!preview || preview.credentialId !== caller!.credentialId || !await holdsStill(q, preview, now)) throw missing("Preview");
      const drafts = contents(preview), page = await draftPage(drafts, path), file = page.file ? await drafts.file(page.file) : page.media ? await drafts.media(page.media) : null, body = page.body ?? file?.bytes ?? new Uint8Array();
      const answer = { status: page.status, type: page.headers["Content-Type"] ?? typeOf(path), headers: page.headers, size: body.length };
      if (body.length > 5 * 1024 ** 2) return answer;
      try { return { ...answer, text: new TextDecoder("utf-8", { fatal: true }).decode(body) }; } catch { return { ...answer, base64: Buffer.from(body).toString("base64") }; }
    },
  }),
  preview_revoke: handle("preview_revoke", {
    async run(context, { slug, preview: id }) {
      const { q, caller, now, record } = context, site = await openArtifact(context, slug, "drafts"), preview = await previewById(q, site.id, id, now);
      if (!preview || (preview.userId !== caller!.userId && site.ownerId !== caller!.userId)) throw missing("Preview");
      await endPreview(q, id, now);
      await record({ site, target: id, after: { revoked: true } });
      return { revoked: true };
    },
  }),
};
