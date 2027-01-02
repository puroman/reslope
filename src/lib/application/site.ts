import { usedCapabilities } from "@reslope/contracts/capabilities";
import type { ReaderDetails } from "@reslope/contracts/browser";
import { participantTone } from "@reslope/contracts/directory";
import { z } from "zod";
import { anonIdFromRequest } from "@/lib/anon";
import { errorResponse, json, privateJson } from "@/lib/api-http";
import { projectStatus } from "@/lib/artifact-status";
import { apiAuditContext } from "@/lib/audit";
import { describePermissions, requirePermission, requireVisiblePermission } from "@/lib/authz";
import { config } from "@/lib/config";
import { rbacQuery } from "@/lib/db";
import { countVersions } from "@/lib/db-sites";
import { afterResponse } from "@/lib/deferred-work";
import { mainAccessBySlug } from "@/lib/listing-access";
import { getSiteSharing } from "@/lib/main-link";
import { activeMainPasscode } from "@/lib/main-passcode";
import { captureEvent } from "@/lib/product-analytics";
import { requestBase } from "@/lib/public-base";
import { publicationPolicy } from "@/lib/publication-policy";
import { isTokenSession } from "@/lib/publish-token";
import { accountSiteRole, peopleTenants } from "@/lib/rbac-access";
import { getReadableView, refuseView } from "@/lib/read-view";
import { assertMutationOrigin } from "@/lib/request-auth";
import { resolveSession } from "@/lib/session";
import { policy } from "@/lib/settings";
import { logSiteOpen } from "@/lib/share";
import { anonymousCanRead, isLinkPreviewBot, readCardDescription, thumbnailKeyFor } from "@/lib/share-card";
import { isAppMember } from "@/lib/sharing/app-access";
import { readerVisit } from "@/lib/site-author";
import { getDescription } from "@/lib/site-details";
import { readSiteConnectors } from "@/lib/site-connectors";
import { describePreview, getSitePreview, refreshDerivedPreview } from "@/lib/site-preview";
import { deleteSite, getSiteView, publicSite, renameSite, siteUrl } from "@/lib/sites";
import { getStorage } from "@/lib/storage";
import { getSiteTags, listTagGroups } from "@/lib/tags";
import type { Session, Site, Version } from "@/lib/types";
import { shareAddress } from "@/lib/site-shares";
import { isSitePinned, loadSiteParticipants } from "@/lib/user-pins";
import { versionCapabilities } from "@/lib/version-capabilities";
import { readerDataLevel } from "./artifact-data";

type Context = { params: Promise<{ slug: string }> };
type Permissions = Awaited<ReturnType<typeof describePermissions>>;
interface View { site: Site; version: Version; session: Session | null }

const renameBody = z.object({ title: z.string() });
const notFound = () => json({ error: "site not found" }, 404);

/** Tells the reader page what stands between this reader and the artifact. Other callers get a plain 404. */
async function refuseReader(request: Request, site: Site, versionMissing: boolean | undefined): Promise<Response> {
  if (versionMissing) return privateJson({ error: "Version not found", code: "reader_version_missing" }, 404);
  const passcodeOpens = versionMissing === undefined && await activeMainPasscode(site)
    && await publicationPolicy.allowsVersion(site, site.currentVersionId);
  if (passcodeOpens) return privateJson({ error: "Passcode required", code: "main_passcode_required" }, 403);
  const bot = isLinkPreviewBot(request.headers.get("user-agent"));
  return privateJson({ error: "Access denied", code: bot ? "reader_preview_forbidden" : "reader_forbidden" }, 403);
}

async function readerDetails(site: Site, session: Session | null): Promise<ReaderDetails> {
  const [tags, groups, people, { policy: { audience } }, pinned] = await Promise.all([
    getSiteTags(site.id), listTagGroups(), peopleTenants(session).then(tenants => loadSiteParticipants(tenants.has(site.tenantId) ? [site.id] : [])),
    getSiteSharing(site), session ? isSitePinned(session.userId, site.id) : false,
  ]);
  return {
    tags, audience, pinned, visibility: site.visibility, tagGroups: groups.map(({ name, label }) => ({ name, label })),
    participants: (people[site.id] ?? []).map(({ id, name, role, avatarUrl }) => ({ name, role, avatarUrl, tone: participantTone(id) })),
  };
}

/** What the reader page needs to talk to the artifact's shared data. */
async function readerData(request: Request, { site, version, session }: View) {
  const dataLevel = version.capabilities.db && session ? await readerDataLevel(request, site.id, version.id) : undefined;
  return dataLevel ? { dataLevel } : {};
}

/** The card a link preview would show, for an artifact that anyone may open. */
async function readerCard(request: Request, { site, version }: View, description: string | null) {
  if (!await anonymousCanRead(requestBase(request), site, version.id)) return {};
  return { publicCard: {
    description: description ?? await readCardDescription(site, version),
    imageKey: await thumbnailKeyFor(site.id, version.id).catch(() => null),
  } };
}

/** What the reader page shows around the artifact and lets this reader do. */
async function readerControls(request: Request, view: View, permissions: Permissions, description: string | null) {
  const { site, version, session } = view;
  const [details, visit, data, card, appMember, liveSetup] = await Promise.all([
    readerDetails(site, session), readerVisit(site, version.entry, countVersions(site.id)), readerData(request, view),
    readerCard(request, view, description),
    session !== null && !isTokenSession(session) && isAppMember(rbacQuery, site.id, session.userId),
    // A publish token cannot open the setup screens, whoever owns it. They list the connectors of the current version.
    session !== null && !isTokenSession(session) && accountSiteRole(site, session).then(async role =>
      role === "owner" && Boolean((await readSiteConnectors(rbacQuery, site.id))?.connectors.length)),
  ]);
  const { canRename, canDelete, needsLogin, canEditContent, canRollback, canManageLifecycle } = permissions;
  const editable = canEditContent && site.kind !== "document" && !version.packageMeta;
  return {
    ...data, ...card, details, visit, uses: usedCapabilities(version.capabilities),
    ...(appMember && { appMember: true }),
    ...(liveSetup && { liveSetup: true }),
    canFork: !site.takenDownAt,
    ...(config.oidcEnabled && policy.createPolicy === "login" && !session && { forkNeedsLogin: true }),
    discussion: {
      siteId: site.id, filePath: version.entry, packagePaths: Boolean(version.packageMeta),
      userId: session?.userId ?? null, oidcEnabled: config.oidcEnabled,
    },
    ...(editable && { editorAction: site.officialVersionId === version.id ? "new-version" : "edit" }),
    permissions: {
      canRename, canDelete, needsLogin, canEditContent, canRollback, canManageLifecycle,
      canReadSource: Boolean(permissions.canReadSource), canReadAudit: Boolean(permissions.canReadAudit),
      canSaveTemplate: Boolean(session && !session.guest && session.userId === site.ownerId && permissions.canReadSource
        && site.lifecycleState === "active" && !site.draft && !site.takenDownAt && version.id === site.currentVersionId),
    },
  };
}

/** Somebody without an account reads an opened link on the share domain. People with one stay with the comments and versions of the reader. */
export async function sharedElsewhere(siteId: string, link: string | null) {
  const publicAddress = await shareAddress(siteId, link);
  return publicAddress ? { publicAddress } : {};
}

async function projection(request: Request, view: View, controls: string | null) {
  const { site, version, session } = view, reader = controls === "reader";
  const permissions = reader || controls === "sharing" ? await describePermissions(request, site, session) : null;
  const description = await getDescription(site.id);
  return {
    status: await projectStatus(request, site, session, version.id, permissions?.canManageLifecycle),
    ...(reader && permissions && await readerControls(request, view, permissions, description)),
    ...(reader && !session && await sharedElsewhere(site.id, null)),
    ...(permissions?.canManageSharing && { management: {
      visibility: site.visibility, viewerId: session?.userId ?? null, emailDomains: config.allowedEmailDomains,
    } }),
    slug: site.slug, title: site.title, kind: site.kind, description, version: { id: version.id },
  };
}

/** The API view: everything a reader may know, and one source file for those who may export the source. */
async function fullView(request: Request, { site, version, session }: View): Promise<Response> {
  const requested = new URL(request.url).searchParams.get("file");
  const access = (await mainAccessBySlug([site.slug])).get(site.slug);
  const permissions = await describePermissions(request, site);
  // The session may have been revoked since the view was read, and the owner is only named to a current one.
  const current = await resolveSession(request);
  const showsOwner = permissions.canManageSharing || (current !== null && current.userId === site.ownerId);
  const metadata = {
    status: await projectStatus(request, site, session, version.id, permissions.canManageLifecycle),
    slug: site.slug, url: siteUrl(site.slug), ...access, title: site.title, description: await getDescription(site.id),
    preview: describePreview(await getSitePreview(site.id)), kind: site.kind,
    site: { ...publicSite(site), ...(!showsOwner && { ownerId: undefined }), ...access },
    version: { ...version, ...versionCapabilities(version.capabilities) },
  };
  if (!permissions.canReadSource) {
    if (requested !== null) {
      return json({ error: "Reading source files needs edit access to this artifact. GET /api/v1/artifacts/<slug>/text returns its readable text.", code: "source_access_required" }, 403);
    }
    // A package lists its files in its metadata, and those names are part of the source.
    return privateJson({ ...metadata, version: { ...metadata.version, packageMeta: undefined }, sourceAccess: false });
  }
  await requirePermission(request, site, "site.source.export");
  const { packageMeta, entry } = version, storage = getStorage(packageMeta ? "package" : "website");
  const files = packageMeta ? packageMeta.files.map(({ path }) => path) : await storage.list(site.id, version.id);
  const file = requested ?? entry;
  // The entry of a package is a page Reslope adds, so it is not among the files.
  if (!files.includes(file) && !(packageMeta && file === entry)) return json({ error: `file not found: ${file}` }, 404);
  const content = Buffer.from(await storage.read(site.id, version.id, file)).toString("utf8");
  return privateJson({ ...metadata, sourceAccess: true, files, file, content });
}

export async function GET(request: Request, context: Context): Promise<Response> {
  try {
    const { slug } = await context.params;
    const query = new URL(request.url).searchParams, kind = query.get("view"), controls = query.get("controls");
    const projected = kind === "reader" || kind === "metadata", browserReader = projected && controls === "reader";
    const view = await getReadableView(request, slug, { versionAlias: true, browserReader });
    if (!view?.readable) {
      if (!view || view.site.takenDownAt || !browserReader) return refuseView(view);
      return await refuseReader(request, view.site, "versionMissing" in view ? view.versionMissing : undefined);
    }
    if (!projected) return await fullView(request, view);
    const response = privateJson(await projection(request, view, controls));
    if (kind === "reader" && request.method === "GET") {
      afterResponse(() => logSiteOpen(request, view.site, view.session, anonIdFromRequest(request), view.version.id));
    }
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request, context: Context): Promise<Response> {
  try {
    const { slug } = await context.params;
    const site = (await getSiteView(slug))?.site;
    if (!site) return notFound();
    const { actor } = await requireVisiblePermission(request, site, "site.rename");
    // A sandboxed artifact can send writes with the reader's cookies, so the origin has to match.
    await assertMutationOrigin(request, site);
    const { title } = renameBody.parse(await request.json());
    const renamed = await renameSite(slug, title, apiAuditContext(request, actor));
    if (!renamed) return notFound();
    await refreshDerivedPreview(renamed.id);
    return json({ slug: renamed.slug, title: renamed.title });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request, context: Context): Promise<Response> {
  try {
    const { slug } = await context.params;
    const site = (await getSiteView(slug))?.site;
    if (!site) return notFound();
    const { actor } = await requireVisiblePermission(request, site, "site.delete");
    await assertMutationOrigin(request, site);
    if (!await deleteSite(slug, apiAuditContext(request, actor))) return notFound();
    captureEvent("artifact_deleted", { request, site, userId: actor.userId, anonId: actor.anonId });
    return json({ deleted: true, slug });
  } catch (error) {
    return errorResponse(error);
  }
}
