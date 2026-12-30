import { createHash } from "node:crypto";
import { zipSync } from "fflate";
import type { RuntimePublishFile } from "@reslope/contracts/artifact-data-runtime";
import { isPackageInternal, PACKAGE_ORIGINAL, packageTitle, type PackageMeta } from "@reslope/contracts/package-contract";
import { RETRIEVAL_LIMITS, type PatchAnswer } from "@reslope/contracts/retrieval";
import { anonIdFromRequest, ensureAnonId } from "@/lib/anon";
import { appBasePath, appPath } from "@/lib/app-path";
import { declaredCapabilities, readArtifactFile } from "@/lib/artifact-file";
import { auditRow, type AuditContext } from "@/lib/audit";
import { limits } from "@/lib/config";
import { applyDocumentConversion } from "@/lib/convert";
import type { StagedForkData } from "@/lib/data/fork";
import { rbacTransaction } from "@/lib/db";
import { invalidateContentMetadata } from "@/lib/db-content-index";
import {
  claimSiteAudited, getSite, getSiteBySlug, getVersion, listSiteSummaries, listVersions as versionsOf,
} from "@/lib/db-sites";
import { documentTitleOf } from "@/lib/documents/formats";
import { buildDocumentWrapperFiles } from "@/lib/documents/pages";
import {
  assertEditedSize, batchChanges, editApplies, editMode, fileChange, patchedPath, type EditedTree, type FileChange,
} from "@/lib/editing";
import { BadRequestError, SourceChangedError } from "@/lib/errors";
import { forkVisibilityCeiling } from "@/lib/main-link";
import {
  createEditToken, createId, createSlug, SlugConflictError, type InsertAuditInput, type InsertSiteInput, type InsertVersionInput,
  type ListViewer,
} from "@/lib/metadata-model";
import { packagePath, writePackageDirectory } from "@/lib/package-directory";
import { commitVersion, insertSiteWithVersion } from "@/lib/publication-service";
import { withPatchLocations } from "@/lib/publish-operation";
import { publish } from "@/lib/publishing";
import { anonymousExpiresAt, assertQuotaRoom, quotaOwnerFor } from "@/lib/quota";
import { creationTenant } from "@/lib/rbac-access";
import type { RbacQuery } from "@/lib/rbac-store";
import { scheduleContentIndex, type ContentIndexHints } from "@/lib/retrieval/content-index";
import { applyPatch, PatchSizeError } from "@/lib/retrieval/patch";
import { resolveSession } from "@/lib/session";
import { policy } from "@/lib/settings";
import { getPublisher, getStorage, PackedRangeError, safeRelativePath, type Publisher } from "@/lib/storage";
import { scheduleThumbnail } from "@/lib/thumbnails";
import type {
  NewAdminLogEntry, DocumentFormat, EditInput, NormalizedUpload, Site, SiteKind, SiteSummary, UploadInput, Version, VersionInfo, Visibility,
} from "@/lib/types";
import { normalizeUpload } from "@/lib/upload";
import { assertProjectSize } from "@/lib/uploads";
import { versionCapabilities } from "@/lib/version-capabilities";

export const MAX_TITLE_LENGTH = 120;

type Owner = { tenantId?: string; anonOwnerId?: string | null; ownerId?: string | null };
type Published = { site: Site; version: Version };
export interface VersionConflict {
  conflict: true;
  currentVersionId: string;
}

export const siteUrl = (slug: string) => appPath(`/s/${slug}`);

export type PublicSite = Omit<Site, "editToken" | "anonOwnerId" | "takenDownReason" | "lifecycleState" | "lifecycleReason" | "lifecycleReplacementId" | "lifecycleRevision" | "draft"> & { expiresAt: number | null };

/** What anyone who may read the site may know about it. Name each field, so a new column stays private. */
export function publicSite(site: Site): PublicSite {
  const { tenantId, id, slug, title, kind, currentVersionId, createdAt, updatedAt, deletedAt, purgedAt, takenDownAt, ownerId, visibility } = site;
  return {
    tenantId, id, slug, title, kind, currentVersionId, createdAt, updatedAt, deletedAt, purgedAt, takenDownAt,
    expiresAt: anonymousExpiresAt(site), ownerId, visibility,
  };
}

async function liveSite(slug: string): Promise<Site | null> {
  const site = await getSiteBySlug(slug);
  return site && !site.deletedAt ? site : null;
}

/** A version of this site. The id can come from the caller, so one of another site counts as missing. */
async function versionOf(site: Site, versionId: string): Promise<Version | null> {
  const version = await getVersion(versionId);
  return version?.siteId === site.id ? version : null;
}

export async function getSiteView(slug: string, requestedVersionId?: string): Promise<Published | null> {
  const site = await liveSite(slug);
  const version = site && await versionOf(site, requestedVersionId ?? site.currentVersionId);
  return version && { site, version };
}

export async function listVersions(slug: string): Promise<VersionInfo[] | null> {
  const site = await liveSite(slug);
  if (!site) return null;
  const versions = await versionsOf(site.id);
  return versions.map((version, newer) => ({
    ...version, number: versions.length - newer,
    current: version.id === site.currentVersionId, official: version.id === site.officialVersionId,
  }));
}

export async function listSites(viewer?: ListViewer, options?: { withViews?: boolean; ownedOnly?: boolean; limit?: number }): Promise<SiteSummary[]> {
  return listSiteSummaries(viewer, options);
}

export async function listViewerFromRequest(request: Request): Promise<ListViewer> {
  const session = await resolveSession(request);
  return { session, userId: session?.userId ?? null, anonId: anonIdFromRequest(request) };
}

export async function claimSiteRecorded(siteId: string, ownerId: string, ctx: AuditContext, adminLog?: NewAdminLogEntry): Promise<boolean> {
  return claimSiteAudited(siteId, ownerId, auditRow(ctx, siteId, null, "claim"), adminLog);
}

const sizeOfFiles = (files: readonly { bytes: Uint8Array }[]) => files.reduce((total, { bytes }) => total + bytes.byteLength, 0);
const encode = (text: string) => new Uint8Array(Buffer.from(text, "utf8"));
const publisherFor = (meta: PackageMeta | undefined) => getPublisher(meta ? "package" : "website");
const assertRoom = (owner: Owner, bytes: number, sites?: number) => assertQuotaRoom(quotaOwnerFor(owner), { sites, bytes });

type NewSite = { site: Omit<InsertSiteInput, "slug">; version: InsertVersionInput; audit?: InsertAuditInput; forkData?: StagedForkData };
type NewVersion = Omit<InsertVersionInput, "id" | "siteId">;

function stagedTree(storage: Pick<Publisher, "removeVersion">, siteId: string, versionId: string) {
  return {
    // Inside a transaction, because that waits for a commit still in flight.
    isCommitted: () => rbacTransaction(async q => (await q("SELECT id FROM versions WHERE id=$1", [versionId])).length > 0),
    remove: () => storage.removeVersion(siteId, versionId),
  };
}

function startFollowUp(siteId: string, versionId: string, hints?: ContentIndexHints): void {
  scheduleContentIndex(siteId, { ...hints, versionId });
  scheduleThumbnail(siteId, versionId);
}

const SLUG_ATTEMPTS = 6;

async function insertWithFreshSlug({ site, version, audit, forkData }: NewSite): Promise<"applied"> {
  for (let left = SLUG_ATTEMPTS; left > 0; left--) {
    try {
      await insertSiteWithVersion({ ...site, slug: createSlug() }, version, audit, forkData);
      return "applied";
    } catch (error) {
      if (!(error instanceof SlugConflictError)) throw error;
    }
  }
  throw new Error("Could not assign a unique slug to the site");
}

async function publishSite(
  siteId: string, versionId: string,
  { stage, staged, hints }: { stage: () => Promise<NewSite>; staged?: ReturnType<typeof stagedTree>; hints?: ContentIndexHints },
): Promise<Published> {
  await publish({ stage, staged, commit: insertWithFreshSlug, afterCommit: () => startFollowUp(siteId, versionId, hints) });
  return { site: (await getSite(siteId))!, version: (await getVersion(versionId))! };
}

interface VersionPublication {
  stage: (versionId: string) => Promise<NewVersion>;
  storage?: Pick<Publisher, "removeVersion">;
  /** Set when an upload session holds the files, already stored under this version. */
  sessionVersionId?: string;
  ctx?: AuditContext;
  action?: "edit" | "rollback";
  hints?: ContentIndexHints;
  patchLocations?: PatchAnswer["edits"];
}

async function publishVersion(site: Site, publication: VersionPublication): Promise<Published | null>;
async function publishVersion(site: Site, publication: VersionPublication, expectedVersionId: string | undefined): Promise<Published | VersionConflict | null>;
async function publishVersion(
  site: Site,
  { stage, storage = getPublisher(), sessionVersionId, ctx, action = "edit", hints, patchLocations }: VersionPublication,
  expectedVersionId?: string,
): Promise<Published | VersionConflict | null> {
  const id = sessionVersionId ?? createId("ver");
  const outcome = await publish<InsertVersionInput>({
    stage: async () => ({ ...await stage(id), id, siteId: site.id }),
    staged: sessionVersionId ? undefined : stagedTree(storage, site.id, id),
    commit: (version, expected) => withPatchLocations(patchLocations, () =>
      commitVersion(site.id, version, ctx && auditRow(ctx, site.id, id, action), expected)),
    afterCommit: () => startFollowUp(site.id, id, hints),
  }, expectedVersionId);
  if (outcome === "gone") return null;
  const latest = await getSite(site.id);
  if (!latest) return null;
  return outcome === "stale" ? { conflict: true, currentVersionId: latest.currentVersionId } : { site: latest, version: (await getVersion(id))! };
}

async function newSiteRow(id: string, owner: Owner, site: Pick<InsertSiteInput, "title" | "kind" | "visibility" | "draft">): Promise<Omit<InsertSiteInput, "slug">> {
  const ownerId = owner.ownerId ?? null;
  return {
    ...site, id, ownerId, anonOwnerId: owner.anonOwnerId ?? null,
    tenantId: await creationTenant(ownerId, owner.tenantId),
    // The edit token is the only key to an anonymous site. An account needs none.
    editToken: ownerId ? "" : createEditToken(),
  };
}

interface UploadCommit {
  session: { tenantId?: string; siteId: string; versionId: string; targetSlug?: string | null; files?: readonly { relpath: string; bytes: number; sha256?: string }[]; packageOptions?: { name?: string } | null };
  entry: string;
  packageMeta?: PackageMeta;
  title?: string;
  draft?: boolean;
  official?: boolean;
  capabilities?: Version["capabilities"];
  expectedVersionId?: string;
  ctx?: AuditContext;
  document?: { format: DocumentFormat; name: string; relpath: string };
}
type UploadAnswer = {
  slug: string; url: string; title: string; kind: SiteKind; versionId: string; visibility?: Visibility; editToken?: string;
  expiresAt?: number | null; officialVersionId?: string | null; officialRevision?: number;
} & ReturnType<typeof versionCapabilities>;

async function addDocumentPages(storage: Publisher, siteId: string, versionId: string, { format, name, relpath }: NonNullable<UploadCommit["document"]>) {
  const size = await storage.sizeOf(siteId, versionId, relpath);
  if (size === null) throw new BadRequestError("The uploaded document is not in storage (the session may have expired or been cleaned up); please start the upload again");
  const pages = buildDocumentWrapperFiles(appBasePath(), { format, originalName: name, originalRelpath: relpath }, size, null);
  for (const page of pages) await storage.writeFileToVersion(siteId, versionId, page.relpath, page.bytes);
}

function uploadTitle({ session, title, packageMeta, document, entry }: UploadCommit, name?: string): string {
  const fallback = packageMeta ? packageMeta.archive?.name || packageTitle(packageMeta.files.map(file => file.path))
    : document ? documentTitleOf(document.name) : entry.replace(/\.html?$/i, "");
  // Clients send the name of the folder or archive when nobody typed a title.
  const typed = title?.trim() !== session.packageOptions?.name && title?.trim();
  return typed || name || title?.trim() || fallback || "Untitled site";
}

const uploadAnswer = ({ site, version }: Published) => ({
  slug: site.slug, url: siteUrl(site.slug), title: site.title, kind: site.kind, versionId: version.id,
  ...versionCapabilities(version.capabilities), officialVersionId: site.officialVersionId, officialRevision: site.officialRevision,
});

/** Publishes the files an upload session has stored, as a new site or as a version of the session's target. */
export async function commitUploadedVersion(request: Request, input: UploadCommit): Promise<UploadAnswer> {
  const { packageMeta, official, document, draft, ctx, entry } = input;
  const { siteId, versionId, targetSlug, files, tenantId } = input.session;
  if (targetSlug && draft !== undefined) throw new BadRequestError("Set Draft through the lifecycle endpoint when updating an artifact");
  if (draft && official) throw new BadRequestError("Draft and Official cannot be set together");
  const storage = publisherFor(packageMeta);
  if (document) await addDocumentPages(storage, siteId, versionId, document);
  const { byteSize, fileCount: stored } = await storage.measureVersion(siteId, versionId);
  const fileCount = packageMeta?.files.length ?? stored;
  if (!fileCount && !packageMeta?.directories.length) throw new Error("No files were written");
  if (!packageMeta) assertProjectSize(byteSize, limits.maxBytes);
  const about = await readArtifactFile(storage, siteId, versionId), capabilities = declaredCapabilities(about, input.capabilities);
  const version = { entry, packageMeta, documentFormat: document?.format, fileCount, byteSize, source: "upload", official, capabilities } as const;
  const hints = { uploads: files };

  if (targetSlug) {
    const site = (await getSiteView(targetSlug))?.site;
    if (!site) throw new BadRequestError("site not found");
    await assertRoom(site, byteSize);
    if (site.id !== siteId) throw new BadRequestError("upload session does not belong to this site");
    const result = await publishVersion(site, { sessionVersionId: versionId, ctx, hints, stage: async () => version }, input.expectedVersionId);
    if (!result) throw input.expectedVersionId ? Object.assign(new Error("site not found"), { statusCode: 404 }) : new BadRequestError("site not found");
    if ("conflict" in result) throw Object.assign(new Error("Version conflict"), { statusCode: 409, currentVersionId: result.currentVersionId });
    return uploadAnswer(result);
  }

  const { anonId } = ensureAnonId(request);
  const session = await resolveSession(request);
  const owner: Owner = { tenantId, ...(session ? { ownerId: session.userId } : { anonOwnerId: anonId }) };
  await assertRoom(owner, byteSize, 1);
  const kind = document ? "document" : "folder";
  const published = await publishSite(siteId, versionId, {
    hints,
    stage: async () => ({
      site: await newSiteRow(siteId, owner, { draft, title: uploadTitle(input, about?.name), kind, visibility: policy.defaultVisibility }),
      version: { ...version, id: versionId, siteId },
      audit: ctx && auditRow(ctx, siteId, versionId, "create"),
    }),
  });
  const { site } = published;
  return {
    ...uploadAnswer(published), visibility: site.visibility, expiresAt: anonymousExpiresAt(site),
    ...(!site.ownerId && { editToken: site.editToken }),
  };
}

export async function createSite(input: UploadInput, owner: Owner = {}, ctx?: AuditContext): Promise<Published> {
  const { draft, official } = input;
  if (draft && official) throw new BadRequestError("Draft and Official cannot be set together");
  const { files, entry, title, kind, document } = await applyDocumentConversion(normalizeUpload(input));
  await assertRoom(owner, sizeOfFiles(files), 1);
  const siteId = createId("site"), versionId = createId("ver"), storage = getPublisher();
  return publishSite(siteId, versionId, {
    staged: stagedTree(storage, siteId, versionId),
    stage: async () => {
      const size = await storage.writeVersionFiles(siteId, versionId, files);
      const about = await readArtifactFile(storage, siteId, versionId), capabilities = declaredCapabilities(about, input.capabilities);
      return {
        site: await newSiteRow(siteId, owner, { draft, title: input.title?.trim() || about?.name || title, kind, visibility: policy.defaultVisibility }),
        version: { id: versionId, siteId, entry, ...size, documentFormat: document?.format, source: "upload", official, capabilities },
        audit: ctx && auditRow(ctx, siteId, versionId, "create"),
      };
    },
  });
}

/** Publishes a version that takes every file from the upload and none from the version before it. */
async function publishReplacement(
  site: Site, { official, capabilities }: UploadInput, { entry, files, document }: NormalizedUpload, source: "upload" | "edit",
  ctx: AuditContext, expectedVersionId?: string,
) {
  await assertRoom(site, sizeOfFiles(files));
  const storage = getPublisher();
  const stage = async (versionId: string) => ({
    entry, documentFormat: document?.format, ...await storage.writeVersionFiles(site.id, versionId, files), source, official,
    capabilities: declaredCapabilities(await readArtifactFile(storage, site.id, versionId), capabilities),
  });
  return publishVersion(site, { ctx, stage }, expectedVersionId);
}

export function replaceDocument(slug: string, input: UploadInput, ctx: AuditContext): Promise<Published | null>;
export function replaceDocument(slug: string, input: UploadInput, ctx: AuditContext, expectedVersionId: string | undefined): Promise<Published | VersionConflict | null>;
export async function replaceDocument(slug: string, input: UploadInput, ctx: AuditContext, expectedVersionId?: string): Promise<Published | VersionConflict | null> {
  const site = await liveSite(slug);
  if (!site) return null;
  if (site.kind !== "document") throw new BadRequestError("Only document sites support whole-file re-upload; use the edit endpoint for site content");
  const upload = await applyDocumentConversion(normalizeUpload(input));
  if (upload.kind !== "document") throw new BadRequestError("A new version of a document site must still be a single pdf / pptx / ppt / docx / doc file");
  return publishReplacement(site, input, upload, "upload", ctx, expectedVersionId);
}

/**
 * The current version when it is one HTML page. A page over the request limit arrives in parts and is stored as a
 * folder with one file, so a pasted page can replace it.
 */
async function lonePage(site: Site): Promise<Version | null> {
  const version = await getVersion(site.currentVersionId);
  return version?.fileCount === 1 && !version.packageMeta && /\.html$/i.test(version.entry) ? version : null;
}

/** Without an expected version the last writer wins. The kind of a site never changes. */
export async function replaceSiteContent(
  slug: string, input: UploadInput, ctx: AuditContext, expectedVersionId?: string,
): Promise<Published | VersionConflict | null> {
  const site = await liveSite(slug);
  if (!site) return null;
  if (site.kind === "document") throw new BadRequestError("Whole-file re-upload for document sites does not go through this path; re-upload in file mode instead");
  const upload = normalizeUpload(input);
  if (upload.kind === "document") throw new BadRequestError("A new version of an HTML site cannot be a single document file");
  const page = site.kind === "folder" && upload.kind === "single" ? await lonePage(site) : null;
  if (page) {
    // The page keeps its name, so links to it still open. A version published meanwhile can hold more files: that is a conflict.
    const renamed = { ...upload, entry: page.entry, files: upload.files.map(file => ({ ...file, relpath: page.entry })) };
    return publishReplacement(site, input, renamed, "edit", ctx, expectedVersionId ?? page.id);
  }
  if (upload.kind !== site.kind) {
    const [now, next] = site.kind === "single" ? ["single-file", "a single HTML file"] : ["multi-file", "a multi-file tree"];
    throw new BadRequestError(`A site's shape cannot change: this is a ${now} site, so the new version must also be ${next}`);
  }
  return publishReplacement(site, input, upload, "edit", ctx, expectedVersionId);
}

/** The files of a version as their owner stored them, without the pages Reslope adds to a package. */
export async function exportSiteZip(slug: string, versionId?: string): Promise<{ site: Site; versionId: string; filename: string; bytes: Uint8Array } | null> {
  const view = await getSiteView(slug, versionId);
  if (!view) return null;
  const { site, version: { id, packageMeta: meta } } = view;
  const storage = getStorage(meta ? "package" : "website");
  const paths = meta ? meta.files.map(file => file.path).filter(path => !isPackageInternal(path)) : await storage.list(site.id, id);
  const entries: Record<string, Uint8Array> = {};
  for (const path of paths) entries[path] = await storage.read(site.id, id, path);
  for (const directory of meta?.directories ?? []) entries[directory + "/"] = new Uint8Array();
  return { site, versionId: id, filename: `${site.slug}-${id}.zip`, bytes: zipSync(entries, { level: 6 }) };
}

/** An edited archive becomes a folder: its original bytes belong to the version they were uploaded for. */
async function writeEditedPackage(site: Site, versionId: string, { archive, ...meta }: PackageMeta, changes: FileChange[]): Promise<PackageMeta> {
  const changed = new Map(changes.map(({ path, content }) => [path, { path, size: Buffer.byteLength(content) }]));
  const edited: PackageMeta = { ...meta, source: "folder", files: [...meta.files.filter(({ path }) => !changed.has(path)), ...changed.values()] };
  if (archive) await getPublisher().writeFileToVersion(site.id, versionId, PACKAGE_ORIGINAL, new Uint8Array());
  await writePackageDirectory(site.id, versionId, edited, site.title);
  return edited;
}

async function matchesDigest(storage: Publisher, { siteId, id }: Version, { path, ifMatch }: FileChange): Promise<boolean> {
  if (ifMatch === undefined) return true;
  if (await storage.stat(siteId, id, path) !== "file") return false;
  return createHash("sha256").update(await storage.read(siteId, id, path)).digest("hex") === ifMatch.toLowerCase();
}

async function readForPatch(storage: Publisher, { siteId, id }: Version, path: string): Promise<Uint8Array> {
  const size = await storage.sizeOf(siteId, id, path);
  if (size === null) throw new BadRequestError("Patch path must name an existing text file");
  if (size > RETRIEVAL_LIMITS.maxPatchFileBytes) throw new PatchSizeError();
  if (size === 0) return new Uint8Array();
  const { bytes, total } = await storage.readRange(siteId, id, path, 0, size - 1, { currentOnly: true });
  if (total > RETRIEVAL_LIMITS.maxPatchFileBytes) throw new PatchSizeError();
  return bytes;
}

export async function editSite(
  slug: string,
  edit: EditInput | { files: RuntimePublishFile[]; capabilities: Version["capabilities"] },
  ctx: AuditContext,
  expectedVersionId?: string,
  baseVersionId?: string,
): Promise<Published & { patchLocations?: PatchAnswer["edits"] } | VersionConflict | null> {
  const site = await liveSite(slug);
  if (!site) return null;
  const mode = editMode(edit);
  const conflict: VersionConflict = { conflict: true, currentVersionId: site.currentVersionId };
  if (!editApplies(mode, site, expectedVersionId, baseVersionId)) return conflict;
  const base = await versionOf(site, baseVersionId ?? site.currentVersionId);
  if (!base) return null;
  const { entry, packageMeta: meta } = base;
  const storage = publisherFor(meta);
  const tree: EditedTree = { kind: site.kind, entry, toPath: path => meta ? packagePath(path) : safeRelativePath(path) };

  let changes: FileChange[] = [];
  let patchLocations: PatchAnswer["edits"] | undefined;
  if ("files" in edit && edit.files) {
    changes = batchChanges(edit.files, tree, limits.maxFiles);
    for (const change of changes) if (!await matchesDigest(storage, base, change)) return conflict;
  } else if ("edits" in edit && edit.edits) {
    const path = patchedPath(edit.path, tree);
    let source: Uint8Array;
    try {
      source = await readForPatch(storage, base, path);
    } catch (error) {
      if (!(error instanceof PackedRangeError)) throw error;
      // Only old versions are packed, so another version was probably published just now.
      const latest = await getSite(site.id);
      if (!latest || latest.deletedAt) return null;
      if (latest.currentVersionId !== expectedVersionId) return { conflict: true, currentVersionId: latest.currentVersionId };
      throw new BadRequestError("This file is stored in a history pack. Use update to replace the artifact.");
    }
    const patch = applyPatch(path, source, edit.edits);
    changes = [{ path, content: patch.content }];
    patchLocations = patch.locations;
  } else if (mode === "file") changes = [fileChange(edit as EditInput, tree)];

  const writeEdit = async (versionId: string): Promise<NewVersion> => {
    const kept = { entry, source: "edit" } as const;
    if (mode === "capabilities") {
      await assertRoom(site, base.byteSize);
      await storage.copyVersionTree(site.id, base.id, versionId);
      return { ...kept, packageMeta: meta, documentFormat: base.documentFormat, fileCount: base.fileCount, byteSize: base.byteSize };
    }
    const files = changes.map(({ path, content }) => ({ relpath: path, bytes: encode(content) }));
    // Also for a single page: an upload in parts can have given it more files, whatever the version says.
    await storage.copyVersionTree(site.id, base.id, versionId);
    for (const { relpath, bytes } of files) await storage.writeFileToVersion(site.id, versionId, relpath, bytes);
    const packageMeta = meta && await writeEditedPackage(site, versionId, meta, changes);
    const measured = await storage.measureVersion(site.id, versionId);
    const size = { byteSize: measured.byteSize, fileCount: packageMeta?.files.length ?? measured.fileCount };
    assertEditedSize(size, limits);
    await assertRoom(site, size.byteSize);
    return { ...kept, packageMeta, ...size };
  };
  const stage = async (versionId: string) => ({
    ...await writeEdit(versionId),
    capabilities: declaredCapabilities(await readArtifactFile(storage, site.id, versionId), edit.capabilities),
  });
  const hints = { copy: { siteId: site.id, versionId: base.id }, changed: changes.map(({ path }) => path) };
  const result = await publishVersion(site, { stage, storage, ctx, hints, patchLocations }, expectedVersionId);
  return result && "site" in result && patchLocations ? { ...result, patchLocations } : result;
}

export async function forkSite(
  slug: string,
  owner: Owner,
  ctx?: AuditContext,
  checkedCurrentVersionId?: string,
  prepareData?: (source: Site, siteId: string) => Promise<StagedForkData>,
  sourceVersionId = checkedCurrentVersionId,
): Promise<Published | null> {
  const source = await liveSite(slug);
  if (!source) return null;
  if (checkedCurrentVersionId !== undefined && checkedCurrentVersionId !== source.currentVersionId) {
    throw new SourceChangedError();
  }
  const original = await versionOf(source, sourceVersionId ?? source.currentVersionId);
  if (!original) return null;
  await assertRoom(owner, original.byteSize, 1);
  if (prepareData && !ctx?.authorizationRequest) throw new Error("Copying data requires source authorization");

  const siteId = createId("site"), versionId = createId("ver");
  const { packageMeta, entry, capabilities } = original;
  const storage = publisherFor(packageMeta), tree = stagedTree(storage, siteId, versionId);
  let forkData: StagedForkData | undefined;
  return publishSite(siteId, versionId, {
    hints: { copy: { siteId: source.id, versionId: original.id } },
    staged: { ...tree, remove: async () => { await Promise.all([tree.remove(), forkData?.discard()]); } },
    stage: async () => {
      forkData = await prepareData?.(source, siteId);
      await storage.copyVersionTree(source.id, original.id, versionId, siteId);
      const copied = await storage.measureVersion(siteId, versionId);
      await assertRoom(owner, copied.byteSize + (forkData?.snapshot?.byteSize ?? 0), 1);
      const visibility = await forkVisibilityCeiling(source, original.id, policy.defaultVisibility);
      return {
        site: await newSiteRow(siteId, owner, { title: `${source.title} (copy)`, kind: source.kind, visibility }),
        version: {
          id: versionId, siteId, entry, packageMeta, capabilities, documentFormat: original.documentFormat, source: "fork",
          byteSize: copied.byteSize, fileCount: packageMeta ? original.fileCount : copied.fileCount,
        },
        audit: ctx && {
          ...auditRow(ctx, siteId, versionId, "fork"),
          sourceSiteId: source.id, sourceVersionId: original.id, forkCurrentVersionId: source.currentVersionId,
        },
        forkData,
      };
    },
  });
}

/** Publishes a copy of an earlier version, so the versions in between stay in the history. */
export async function rollbackTo(slug: string, versionId: string, ctx?: AuditContext): Promise<Published | null> {
  const site = await liveSite(slug);
  const target = site && await versionOf(site, versionId);
  if (!target) return null;
  await assertRoom(site, target.byteSize);
  const { entry, packageMeta, capabilities } = target;
  const storage = publisherFor(packageMeta);
  return publishVersion(site, {
    storage, ctx, action: "rollback", hints: { copy: { siteId: site.id, versionId: target.id } },
    stage: async copyId => {
      await storage.copyVersionTree(site.id, target.id, copyId);
      const copied = await storage.measureVersion(site.id, copyId);
      await assertRoom(site, copied.byteSize);
      return {
        entry, packageMeta, capabilities, documentFormat: target.documentFormat, source: "rollback",
        byteSize: copied.byteSize, fileCount: packageMeta ? target.fileCount : copied.fileCount,
      };
    },
  });
}

/** Checks the permission again inside the transaction when the change comes from a request. */
async function changeSite(
  site: Site, permission: "site.rename" | "site.delete", action: "rename" | "delete", ctx: AuditContext | undefined,
  change: (q: RbacQuery) => Promise<void>,
): Promise<void> {
  if (!ctx?.authorizationRequest) return rbacTransaction(change);
  const { withPermissionCommit } = await import("@/lib/authorized-commit");
  const { writeCommitAudit } = await import("@/lib/publication-commit");
  await withPermissionCommit(ctx.authorizationRequest, site.id, permission, async q => {
    await change(q);
    await writeCommitAudit(q, auditRow(ctx, site.id, null, action));
  });
}

export async function renameSite(slug: string, rawTitle: string, ctx?: AuditContext): Promise<Site | null> {
  const site = await liveSite(slug);
  if (!site) return null;
  const title = rawTitle.trim();
  if (!title) throw new BadRequestError("The title cannot be empty");
  if (title.length > MAX_TITLE_LENGTH) throw new BadRequestError(`The title is too long (at most ${MAX_TITLE_LENGTH} characters)`);
  await changeSite(site, "site.rename", "rename", ctx, async q => {
    await q("UPDATE sites SET title=$1,updated_at=$2 WHERE id=$3", [title, Date.now(), site.id]);
    await invalidateContentMetadata(q, site.id);
  });
  scheduleContentIndex(site.id, "metadata");
  return getSite(site.id);
}

export async function deleteSite(slug: string, ctx?: AuditContext): Promise<boolean> {
  const site = await liveSite(slug);
  if (!site) return false;
  await changeSite(site, "site.delete", "delete", ctx, async q => {
    await q("UPDATE sites SET deleted_at=$1,updated_at=$1 WHERE id=$2 AND deleted_at IS NULL", [Date.now(), site.id]);
  });
  return true;
}
