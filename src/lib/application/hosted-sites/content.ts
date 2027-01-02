// Creates a site, changes its files and decides which version visitors see.
import type { SharingPolicy } from "@reslope/contracts/sharing-policy";
import { assertCanCreate } from "@/lib/auth";
import { rbacQuery } from "@/lib/db";
import { conflict, forbidden, invalid, missing } from "@/lib/hosted-sites/errors";
import { saveGrant } from "@/lib/hosted-sites/grants";
import { readSetting } from "@/lib/hosted-sites/ledger";
import { bump, isActivated, liveHosts, readState, recordPublication, setState } from "@/lib/hosted-sites/publishing";
import { assertApproved } from "@/lib/hosted-sites/reviews";
import { changeMainLink, getSiteSharing } from "@/lib/main-link";
import { recordOf, revisionOf, stateAt } from "@/lib/hosted-sites/records";
import { createId, toSite } from "@/lib/metadata-model";
import { writeCommitAudit } from "@/lib/publication-commit";
import { auditRow } from "@/lib/audit";
import { changeOfficial } from "@/lib/sharing/official";
import { actingAs, afterCommit, commitFiles, commitSite, discard, previewChange, stageChange, stageFiles, versionExists, type Staged } from "@/lib/site-content";
import { assertMayPublish, followOfficial } from "@/lib/site-publishing";
import { adopt, assertRecordsFit, publishOne } from "@/lib/site-records";
import { checkSite, jsonSchema, starter, typeOf, versionManifest, versionRules, type SiteRules } from "@/lib/site-rules";
import { getStorage, safeRelativePath } from "@/lib/storage";
import type { Site } from "@/lib/types";
import { lockSuffix, openArtifact, requireHosts } from "./artifact";
import type { Caller } from "./caller";
import { handle, type Context } from "./context";
import { hostViews } from "./hosts";
import { restoreRecords } from "./records";

const credentialOf = (caller: Caller | null) => ({ id: caller!.credentialId, userId: caller!.userId! });
/** Read before the transaction, where the files are made ready. The transaction asks again. */
const outside = (caller: Caller | null) => ({ q: rbacQuery, caller });
const about = (site: Site) => ({ slug: site.slug, title: site.title, url: `/s/${site.slug}`, latestVersion: site.currentVersionId, officialVersion: site.officialVersionId ?? null, officialRevision: site.officialRevision ?? 0 });

const moved = (site: Site) => conflict("version_conflict", "Somebody saved a newer version. Read it, then send your change again.", { latestVersion: site.currentVersionId });
async function editable(caller: Caller | null, slug: string, expected?: string) {
  const site = await openArtifact(outside(caller), slug, "write");
  if (site.kind === "document") throw conflict("not_a_site", "This artifact is a document. Create a site for your pages.");
  if (expected && expected !== site.currentVersionId) throw moved(site);
  return site;
}
/** The change was made from one version, so it is saved only on top of that one. */
async function save(context: Context, slug: string, base: string | undefined, staged: Staged) {
  const { q, caller, request, record } = context, site = await openArtifact(context, slug, "write", { lock: true });
  if (base && site.currentVersionId !== base) throw moved(site);
  await commitFiles(q, site, staged, credentialOf(caller), request);
  await record({ site, target: staged.version.id, before: { version: site.currentVersionId }, after: { version: staged.version.id, files: staged.version.fileCount } });
  context.after(() => afterCommit(staged));
  return { version: staged.version.id, files: staged.version.fileCount, bytes: staged.version.byteSize, previousVersion: site.currentVersionId, published: false, rules: summary(staged.rules) };
}

const summary = (rules: SiteRules) => ({
  name: rules.site.name ?? null, canonicalHost: rules.site.canonicalHost ?? null, languages: rules.site.locales ? [rules.site.locales.default, ...rules.site.locales.others] : rules.site.language ? [rules.site.language] : [],
  routes: [...rules.routes].sort((a, b) => a.index - b.index).map(({ pattern, template, file, dir, collection }) => ({ path: pattern.source, target: template ?? file ?? dir, ...(collection && { collection }) })),
  collections: Object.entries(rules.collections).map(([name, { public: open, fields }]) => ({ name, public: open, fields: Object.keys(fields) })), redirects: rules.redirects.length,
});
async function versionFor(site: Site, version: string | undefined) {
  if (version && !await versionExists(site.id, version)) throw missing("Version");
  return version ?? site.currentVersionId;
}

/** Refuses a version that visitors may not get yet. For a site that is served, the older paths ask for the same. */
export async function assertPublishable({ q, caller }: Context, site: Site, version: string) {
  if (await isActivated(q, site.id)) return assertMayPublish(q, site, credentialOf(caller), version);
  await assertRecordsFit(q, site.id, version, await versionRules(site.id, version));
  await assertApproved(q, site.id, "version:" + version);
}
export async function setOfficial(context: Context, site: Site & { ownerId: string }, version: string | null, expectedRevision: number | undefined) {
  const { q, caller, request, now } = context, before = site.officialVersionId ?? null, credential = credentialOf(caller);
  if (expectedRevision !== undefined && expectedRevision !== (site.officialRevision ?? 0)) throw conflict("revision_conflict", "Somebody published since you read the site.", { officialVersion: before, officialRevision: site.officialRevision ?? 0 });
  const changed = await changeOfficial(q, site, version, { by: credential.userId, now });
  if (!changed) return site;
  if (await isActivated(q, site.id)) await followOfficial(q, changed, before, credential, now);
  else await recordPublication(q, site.id, "version", { before, after: version }, { userId: credential.userId, credentialId: credential.id }, now);
  await writeCommitAudit(q, auditRow(actingAs(credential, request).audit, site.id, version ?? before, version ? "official.set" : "official.clear"), now);
  return changed;
}
/** Revisions that go out together with a version are checked against the new one. All of it is one transaction. */
async function prepareRecords(context: Context, site: Site & { ownerId: string }, version: string, records: { collection: string; record: string; revision: string }[]) {
  const { q, caller, now } = context, rules = await versionRules(site.id, version), credential = credentialOf(caller), by = { userId: credential.userId, credentialId: credential.id };
  await adopt(q, site, version, rules, Object.keys(rules.collections), by, now);
  for (const { collection, record, revision } of records) {
    const key = { siteId: site.id, collection, id: record };
    await publishOne(q, site, await recordOf(q, key, lockSuffix(true)), await revisionOf(q, key, revision), { rules, by, now });
  }
}
/** The last moment at which a version was official, or the moment after an entry of the history. */
async function momentOf(q: Context["q"], siteId: string, version: string | undefined, publication: string | undefined) {
  const [row] = await q(`SELECT generation FROM hosted_sites_publications WHERE site_id=$1 AND ${publication ? "id=$2" : "kind='version' AND after_id=$2"} ORDER BY generation DESC LIMIT 1`, [siteId, publication ?? version!]);
  if (!row) throw conflict("never_published", publication ? "The history has no such entry." : "Only a version that was published before can come back this way.");
  if (publication) return Number(row.generation);
  const [next] = await q("SELECT MIN(generation) AS generation FROM hosted_sites_publications WHERE site_id=$1 AND kind='version' AND generation>$2", [siteId, Number(row.generation)]);
  return next?.generation == null ? Number.MAX_SAFE_INTEGER : Number(next.generation) - 1;
}
export async function openLink(context: Context, site: Site, audience: SharingPolicy["audience"]) {
  const { q, caller, request, now } = context, { policy } = await getSiteSharing(site, q), { id, userId } = credentialOf(caller);
  if (policy.audience === audience) return audience;
  await changeMainLink(q, site, { action: "custom", policy: { ...policy, audience } }, actingAs({ id, userId }, request).by);
  await recordPublication(q, site.id, "sharing", { before: policy.audience, after: audience }, { userId, credentialId: id }, now);
  return policy.audience;
}
const reload = async ({ q }: Context, id: string) => toSite((await q("SELECT * FROM sites WHERE id=$1", [id]))[0]);

export const contentHandlers = {
  site_schema: handle("site_schema", { run: async () => jsonSchema() as Record<string, unknown> }),
  site_create: handle("site_create", {
    async prepare({ caller, request }, { files, starter: kind, title }) {
      if (caller!.kind === "grant" && !caller!.grant.allowCreate) throw forbidden("creation_not_granted", "This token may not create sites. Its owner can allow it with allowCreate.");
      await assertCanCreate(actingAs(credentialOf(caller), request).request);
      return stageFiles(createId("site"), files ?? starter(kind, title));
    },
    undo: discard,
    async run(context, { title }, staged) {
      const { q, caller, request, record, now } = context;
      const { slug } = await commitSite(q, staged, title, credentialOf(caller), request), site = await reload(context, staged.siteId);
      if (caller!.kind === "grant") await saveGrant(q, { ...caller!.grant, artifacts: [...caller!.grant.artifacts, site.id] });
      if (await readSetting(q, "requireReview", false)) await setState(q, site.id, "require_review", true);
      await bump(q, site.id);
      await record({ site, target: staged.version.id, after: { slug, version: staged.version.id } });
      if (caller!.kind === "grant") await context.notify(site.ownerId, `The agent token "${caller!.credentialName}" created the site "${title}".`, site.id);
      context.after(() => afterCommit(staged));
      return { site: { ...about(site), access: (await getSiteSharing(site, q)).policy.audience, hosts: await hostViews(q, site.id, now) }, version: staged.version.id, rules: summary(staged.rules) };
    },
  }),
  site_get: handle("site_get", {
    async run({ q, caller, now }, { slug, version: wanted }) {
      const site = await openArtifact({ q, caller }, slug, "drafts"), version = await versionFor(site, wanted), { rules: source, files } = await versionManifest(site.id, version), { generation, requireReview, held } = await readState(q, site.id);
      let rules: unknown, problems: unknown = [];
      try { rules = summary(await checkSite(site.id, source, files, path => getStorage().read(site.id, version, path))); } catch (error) { problems = (error as { details?: { issues?: unknown } }).details?.issues ?? [{ field: "", message: (error as Error).message }]; }
      return { site: { ...about(site), access: (await getSiteSharing(site, q)).policy.audience, requireReview, waitingForPublisher: held, generation, hosts: await hostViews(q, site.id, now) }, version, files: files.length, rules: rules ?? null, problems };
    },
  }),
  site_files: handle("site_files", {
    async run({ q, caller }, { slug, version: wanted }) {
      const site = await openArtifact({ q, caller }, slug, "drafts"), version = await versionFor(site, wanted);
      return { version, files: (await versionManifest(site.id, version)).files.map(path => ({ path, type: typeOf(path) })) };
    },
  }),
  site_file_get: handle("site_file_get", {
    async run({ q, caller }, { slug, version: wanted, path: name }) {
      const site = await openArtifact({ q, caller }, slug, "drafts"), version = await versionFor(site, wanted), path = safeRelativePath(name), storage = getStorage();
      if (await storage.stat(site.id, version, path) !== "file") throw missing("File");
      if ((await storage.sizeOf(site.id, version, path) ?? 0) > 20 * 1024 * 1024) throw invalid("file_too_large", "Files over 20 MB are only in the export of the artifact.");
      const bytes = await storage.read(site.id, version, path), answer = { version, path, type: typeOf(path), size: bytes.byteLength };
      try { return { ...answer, text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes) }; } catch { return { ...answer, base64: Buffer.from(bytes).toString("base64") }; }
    },
  }),
  site_upload: handle("site_upload", {
    async prepare({ caller }, { slug, files, expectedVersion }) { return stageFiles((await editable(caller, slug, expectedVersion)).id, files); },
    undo: discard,
    run: (context, { slug, expectedVersion }, staged) => save(context, slug, expectedVersion, staged),
  }),
  site_files_update: handle("site_files_update", {
    async prepare({ caller }, { slug, set, delete: drop, expectedVersion }) {
      const site = await editable(caller, slug, expectedVersion);
      return { base: site.currentVersionId, staged: await stageChange(site.id, site.currentVersionId, { set, delete: drop }) };
    },
    undo: ({ staged }) => discard(staged),
    run: (context, { slug }, { base, staged }) => save(context, slug, base, staged),
  }),
  site_validate: handle("site_validate", {
    async run({ caller }, { slug, version: wanted, set, delete: drop }) {
      const site = await openArtifact(outside(caller), slug, "drafts"), version = await versionFor(site, wanted), { rules } = await previewChange(site.id, version, { set, delete: drop });
      return { valid: true, version, rules: summary(rules) };
    },
  }),
  site_publish: handle("site_publish", {
    async run(context, { slug, version, expectedRevision, audience, records }) {
      const { q, caller, now, record, notify } = context, site = await openArtifact(context, slug, "publish", { lock: true }), hosts = await liveHosts(q, site.id);
      requireHosts(caller, hosts);
      if (!await versionExists(site.id, version, q)) throw missing("Version");
      await prepareRecords(context, site, version, records);
      await assertPublishable(context, site, version);
      const changed = await setOfficial(context, site, version, expectedRevision), before = audience && await openLink(context, changed, audience);
      // The link was opened by a folder or a default before. Somebody with the permission has decided now.
      if ((await readState(q, site.id)).held) { await setState(q, site.id, "held", false); await bump(q, site.id); }
      await record({ site, target: version, before: { version: site.officialVersionId ?? null, ...(before && { access: before }) }, after: { version, ...(audience && { access: audience }), hosts, ...(records.length && { records: records.map(one => `${one.collection}/${one.record}`) }) } });
      await notify(site.ownerId, `A version of "${site.title}" was published${hosts.length ? ` on ${hosts.join(", ")}` : ""}.`, site.id);
      const now2 = await reload(context, site.id), access = (await getSiteSharing(now2, q)).policy.audience;
      return { site: { ...about(now2), access, hosts: await hostViews(q, site.id, now) }, version,
        warnings: [...(["public", "anyone"].includes(access) ? [] : ["Only people with access can open the site. Publish with an audience, or open the main link, before a host name can serve it."])] };
    },
  }),
  site_rollback: handle("site_rollback", {
    async run(context, { slug, version, publication, records: withRecords, expectedRevision }) {
      const { q, caller, now, record, notify } = context, site = await openArtifact(context, slug, "publish", { lock: true }), hosts = await liveHosts(q, site.id);
      requireHosts(caller, hosts);
      if (!version === !publication) throw invalid("invalid_input", "Name either a version or an entry of the history.");
      const generation = await momentOf(q, site.id, version, publication), then = await stateAt(q, site.id, generation), target = then.version;
      if (!target || !await versionExists(site.id, target, q)) throw conflict("no_version_then", "No version was published at that moment.");
      // Records first: they are checked against the earlier version, and the version then against all records.
      const records = withRecords ? await restoreRecords(context, site, await versionRules(site.id, target), then.records) : [];
      await assertPublishable(context, site, target);
      const changed = await setOfficial(context, site, target, expectedRevision);
      await record({ site, target, before: { version: site.officialVersionId ?? null }, after: { version: target, generation, hosts, records: records.map(one => one.record) } });
      await notify(site.ownerId, `"${site.title}" was rolled back to an earlier version${withRecords ? " and its records of that moment" : ""}.`, site.id);
      return { site: { ...about(changed), hosts: await hostViews(q, site.id, now) }, version: target, records };
    },
  }),
  site_unpublish: handle("site_unpublish", {
    async run(context, { slug, expectedRevision }) {
      const { q, caller, now, record, notify } = context, site = await openArtifact(context, slug, "publish", { lock: true }), hosts = await liveHosts(q, site.id);
      requireHosts(caller, hosts);
      const changed = await setOfficial(context, site, null, expectedRevision);
      await record({ site, before: { version: site.officialVersionId ?? null, hosts }, after: { version: null } });
      await notify(site.ownerId, `"${site.title}" was unpublished.${hosts.length ? ` ${hosts.join(", ")} went offline.` : ""}`, site.id);
      return { site: { ...about(changed), hosts: await hostViews(q, site.id, now) } };
    },
  }),
  site_access: handle("site_access", {
    async run(context, { slug, audience }) {
      const { q, caller, now, record, notify } = context, site = await openArtifact(context, slug, "publish", { lock: true }), hosts = await liveHosts(q, site.id);
      requireHosts(caller, hosts);
      if (audience !== "private" && site.officialVersionId) await assertPublishable(context, site, site.officialVersionId);
      const before = await openLink(context, site, audience);
      await record({ site, before: { access: before }, after: { access: audience } });
      if (before !== audience) await notify(site.ownerId, `The main link of "${site.title}" is ${audience === "private" ? "closed. Its host names are offline" : "open to everybody"} now.`, site.id);
      const changed = await reload(context, site.id);
      return { site: { ...about(changed), access: audience, hosts: await hostViews(q, site.id, now) } };
    },
  }),
};
