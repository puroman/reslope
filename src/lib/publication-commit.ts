import { assertNotWorkspaceSnapshot } from "@/lib/workspace-snapshot";
import { isDeepStrictEqual } from "node:util";
import { publicationPlan } from "@/lib/application/publication-plan";
import { EditForbiddenError } from "@/lib/auth";
import { config } from "@/lib/config";
import { recordAuthor } from "@/lib/hosted-sites/publishing";
import { isGuestUser } from "@/lib/guest";
import { assertExpectedAccess, getSiteSharing, startMainLink, startsPrivate } from "@/lib/main-link";
import {
  createId, SlugConflictError, toSite, type InsertAuditInput, type InsertSiteInput, type InsertVersionInput,
} from "@/lib/metadata-model";
import { publicationPolicy } from "@/lib/publication-policy";
import { recordPublishedVersion } from "@/lib/publish-operation";
import { assertQuotaRoom, quotaOwnerFor } from "@/lib/quota";
import { recordRbacAudit } from "@/lib/rbac-access";
import type { RbacQuery } from "@/lib/rbac-store";
import { writeOfficial } from "@/lib/sharing/official";
import { reconcileSiteConnectors } from "@/lib/site-connectors";
import { insertInitialSiteDataPointer, type SiteDataSnapshot } from "@/lib/site-data-pointer";
import type { Auditor } from "@/lib/token-powers";
import type { Session, Site } from "@/lib/types";
import { assertMayPublish, followOfficial } from "@/lib/site-publishing";
import { assertUploadClaim } from "@/lib/upload-session";

/** `fixture` lets tests publish without a request, so it is refused everywhere else. */
type PublicationContext =
  | { kind: "authorized"; request: Request; audit: InsertAuditInput; tokenId: string | null; credential: Pick<Session, "id" | "userId"> | null; keepCapabilities?: boolean }
  | { kind: "fixture"; audit?: InsertAuditInput };

const publisher = (context: PublicationContext): Auditor =>
  ({ userId: context.audit?.actorUserId ?? null, tokenId: context.kind === "authorized" ? context.tokenId : null, credential: context.kind === "authorized" ? context.credential : null });

export function assertPublicationFixture(): void {
  if (!process.env.VITEST) throw new Error("Publication requires an authorizationRequest; fixture writes are test-only");
}

export function translateSlugConflict(error: unknown): never {
  const { code, constraint } = Object(error) as { code?: string; constraint?: string };
  const taken = (code === "23505" && constraint === "sites_slug_key") || String(error).includes("UNIQUE constraint failed: sites.slug");
  throw taken ? new SlugConflictError() : error;
}

export async function writeCommitAudit(q: RbacQuery, audit: InsertAuditInput, now = Date.now()): Promise<void> {
  const { id, siteId, versionId, action, editorKind, actorUserId, actorAnonId, method, ip, userAgent } = audit;
  await q(
    `INSERT INTO audit_log(id,site_id,version_id,action,editor_kind,actor_user_id,actor_anon_id,method,ip,user_agent,created_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [id, siteId, versionId, action, editorKind, actorUserId, actorAnonId, method, ip, userAgent, now],
  );
}

/** Adds the version. One that declares no capabilities keeps those of the current version. */
async function insertVersion(q: RbacQuery, siteId: string, version: InsertVersionInput, now: number, currentVersionId?: string) {
  await assertUploadClaim(q);
  const [current] = currentVersionId ? await q("SELECT capabilities FROM versions WHERE site_id=$1 AND id=$2", [siteId, currentVersionId]) : [];
  const before = String(current?.capabilities ?? "{}");
  const after = version.capabilities === undefined ? before : JSON.stringify(version.capabilities);
  await q(
    `INSERT INTO versions(id,site_id,entry,file_count,byte_size,source,created_at,package_meta,capabilities,icon)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [version.id, siteId, version.entry, version.fileCount, version.byteSize, version.source, now,
      version.packageMeta ? JSON.stringify(version.packageMeta) : null, after, version.icon ?? null],
  );
  return { before, after, changed: !isDeepStrictEqual(JSON.parse(before), JSON.parse(after)) };
}

async function finishPublication(
  q: RbacQuery, site: Site, version: InsertVersionInput, context: PublicationContext, now: number,
  { creating, changed }: { creating: boolean; changed: boolean },
): Promise<void> {
  const audit = context.audit && { ...context.audit, siteId: site.id, versionId: version.id };
  if (audit) await writeCommitAudit(q, audit, now);
  if (config.hostedSites && context.kind === "authorized" && context.credential) await recordAuthor(q, site.id, "version:" + version.id, context.credential.id);
  const official = Boolean(version.official);
  const publishOfficial = async () => {
    const credential = context.kind === "authorized" ? context.credential : null;
    if (!creating) await assertMayPublish(q, site, credential, version.id);
    await writeOfficial(q, site.id, version.id, audit?.actorUserId ?? audit?.actorAnonId ?? null, now);
    if (!creating) await followOfficial(q, toSite((await q("SELECT * FROM sites WHERE id=$1", [site.id]))[0]), site.officialVersionId ?? null, credential, now);
    if (audit) await writeCommitAudit(q, { ...audit, id: createId("aud"), action: "official.set" }, now);
  };
  if (context.kind === "fixture") {
    if (official) await publishOfficial();
    return;
  }
  if (changed) {
    const { editorKind: actorKind } = context.audit;
    const detail = { versionId: version.id, previousVersionId: creating ? null : site.currentVersionId, actorKind };
    await recordRbacAudit(q, site.tenantId, publisher(context), "site.data.declaration.change", site.id, JSON.stringify(detail));
  }
  await publicationPolicy.commitVersion({ q, site, versionId: version.id, request: context.request, creating, official, publishOfficial });
}

export async function writePublicationCreation(
  q: RbacQuery, input: InsertSiteInput, version: InsertVersionInput, context: PublicationContext, forkSnapshot?: SiteDataSnapshot | null,
): Promise<void> {
  const authorized = context.kind === "authorized";
  if (!authorized) assertPublicationFixture();
  await assertQuotaRoom(quotaOwnerFor(input), { sites: 1, bytes: version.byteSize + (forkSnapshot?.byteSize ?? 0) }, q);
  const now = Date.now(), ownerId = input.ownerId ?? null;
  // Private until the access that the same request asked for is applied, or the owner chooses one.
  const waiting = authorized && (!!context.audit.privateCreation || startsPrivate(context.request, ownerId) || publicationPlan.getStore()?.visibility !== undefined);
  const visibility = waiting || await isGuestUser(ownerId, q) ? "private" : input.visibility;
  await q(
    `INSERT INTO sites(id,slug,title,kind,current_version_id,created_at,updated_at,edit_token,anon_owner_id,owner_id,visibility,tenant_id,draft)
     VALUES($1,$2,$3,$4,$5,$6,$6,$7,$8,$9,$10,$11,($12=1))`,
    [input.id, input.slug, input.title, input.kind, version.id, now, input.editToken, input.anonOwnerId ?? null, ownerId, visibility,
      input.tenantId ?? (ownerId ? "init" : "anonymous"), input.draft ? 1 : 0],
  );
  const { changed } = await insertVersion(q, input.id, version, now);
  if (forkSnapshot) await insertInitialSiteDataPointer(q, input.id, forkSnapshot);
  await q("INSERT INTO site_comment_settings(site_id,main_policy,reader_access,updated_at) VALUES($1,'login',1,$2)", [input.id, now]);

  const load = async () => toSite((await q("SELECT * FROM sites WHERE id=$1", [input.id]))[0]);
  const startLink = async () => startMainLink(q, await load(), { ...publisher(context), userId: ownerId }, { ceiling: version.source === "fork" ? visibility : undefined, waiting });
  if (!authorized) await startLink();
  await finishPublication(q, await load(), version, context, now, { creating: true, changed });
  if (!authorized) return;
  await startLink();
  const site = await load();
  await assertExpectedAccess(context.request, site.tenantId, () => getSiteSharing(site, q));
  await recordPublishedVersion(q, input.id, version.id, true);
}

export async function writePublicationVersion(q: RbacQuery, site: Site, version: InsertVersionInput, context: PublicationContext): Promise<void> {
  const authorized = context.kind === "authorized";
  if (!authorized) assertPublicationFixture();
  await assertNotWorkspaceSnapshot(q, site.id);
  await assertQuotaRoom(quotaOwnerFor(site), { bytes: version.byteSize }, q);
  if (authorized) {
    startsPrivate(context.request, site.ownerId, false);
    await assertExpectedAccess(context.request, null, () => getSiteSharing(site, q));
  }
  const now = Date.now();
  const { before, after, changed } = await insertVersion(q, site.id, version, now, site.currentVersionId);
  if (changed && authorized && context.keepCapabilities) {
    throw new EditForbiddenError("Only the owner and editors can change this artifact's capabilities. Leave them out to update the content.");
  }
  for (const key of changed ? await reconcileSiteConnectors(q, site.id, before, after) : []) {
    await recordRbacAudit(q, site.tenantId, publisher(context), "site.connector.key.discarded", site.id,
      JSON.stringify({ ...key, versionId: version.id }));
  }
  await q("UPDATE sites SET current_version_id=$1,updated_at=$2 WHERE id=$3", [version.id, now, site.id]);
  await finishPublication(q, site, version, context, now, { creating: false, changed });
  if (authorized) await recordPublishedVersion(q, site.id, version.id);
}
