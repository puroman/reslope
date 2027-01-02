import { PACKAGE_ORIGINAL } from "@reslope/contracts/package-contract";
import type { PreviewCard } from "@/lib/site-preview";
import { anonIdFromRequest } from "@/lib/anon";
import { readCommentAttachment, COMMENT_ATTACHMENT_MAX_BYTES } from "@/lib/comments/attachments";
import { forReaders } from "@/lib/comments/http";
import { limits } from "@/lib/config";
import { sha256hex } from "@/lib/crypto";
import { getSiteBySlug } from "@/lib/db-sites";
import { BadRequestError } from "@/lib/errors";
import { recoverMcpOperation } from "@/lib/publish-operation";
import { getReadableView } from "@/lib/read-view";
import { getStorage, safeRelativePath } from "@/lib/storage";
import { versionCapabilities } from "@/lib/version-capabilities";
import { apiRequest, ApplicationResponseError, callApi } from "./api-dispatch";
import { publishArtifact } from "./publication";
import { applyPublicationEffects, pendingPublication, type PublicationInput } from "./publication-effects";
import { publicationPreview } from "./publication-preview";
import { chunk, openExport, versionFiles } from "./source-export";
import { CHUNK_BYTES } from "./staged-upload";

export { MAX_TITLE_LENGTH } from "@/lib/sites";
export const query = (fields: Record<string, unknown>) => Object.fromEntries(Object.entries(fields)
  .filter(([, value]) => value !== undefined && value !== "").map(([key, value]) => [key, String(value)]));

export async function connection(request: Request, baseUrl: string) {
  const info = await callApi(request, "whoami");
  const { maxFileBytes, maxBytes, maxFiles, archiveMaxBytes, packageUploads, asyncPackages, archiveChunks, shellUploads } = info.uploadLimits;
  return { ...info, baseUrl, limits: { chunkBytes: CHUNK_BYTES, inlineRequestBytes: 2 * 1024 * 1024, maxFileBytes, maxBytes, maxFiles, archiveBytes: archiveMaxBytes, packageUploads, asyncPackages, archiveChunks, shellUploads, officeZipBytes: Math.max(0, limits.inlineUploadMaxBytes - 4096) }, transport: "streamable-http" };
}

/** The authorization API names an artifact by its ID. It answers an unknown one like one that the caller cannot open, so nothing is checked here. */
export const artifactId = async (slug: string) => (await getSiteBySlug(slug))?.id ?? slug;

type Result = Record<string, unknown>;
async function advise(site: Result) {
  const previewNextStep = !site.previewError && await publicationPreview(site);
  return previewNextStep ? { ...site, previewNextStep } : site;
}

export async function uploadList(request: Request) {
  // Open uploads first: one that is submitted between the two reads is then in both lists, never in neither.
  const { uploads } = await callApi(request, "upload_list"), { jobs } = await callApi(request, "upload_jobs");
  const submitted = new Set(jobs.map((job: { versionId: string }) => job.versionId));
  return { uploads: uploads.filter((upload: { versionId: string }) => !submitted.has(upload.versionId)), jobs };
}

export async function uploadStatus(request: Request, versionId: string) {
  const status = await callApi(request, "upload_status", { versionId });
  if (status.status === "completed" && status.targetSlug === null && status.result) status.result = await advise(status.result);
  return status;
}

export async function publish(request: Request, { share, ...input }: PublicationInput & { share?: string | false }) {
  const legacyFingerprint = request.headers.get("x-artifact-operation-input") ?? undefined;
  const { result, replayed } = await publishArtifact(request, input, { legacyFingerprint, advancedShare: share || undefined });
  if (pendingPublication(result)) {
    const pending = result.status !== "failed";
    if (input.visibility) result.visibilityNextStep = pending ? `Access ${input.visibility} is applied when processing completes; confirm with reslope_get_visibility after upload_status reports completed.` : "Access was not changed; inspect the failed package before changing access.";
    if (pending && input.tags) result.tagsNextStep = "Tags are applied when processing completes; poll reslope_upload_status.";
    if (pending && (input.description !== undefined || input.preview !== undefined)) result.detailsNextStep = "Description and preview are applied when processing completes; poll reslope_upload_status.";
    if (share && !replayed) result.nextStep = "After processing completes, request the explicit share using reslope_share.";
    return result;
  }
  if (replayed || input.slug) return result;
  if (share) {
    try { result.share = await callApi(request, "share", { slug: String(result.slug), body: { source: "publish", policy: share } }); }
    catch { result.shareError = "Site created; sharing failed. Retry with reslope_share."; }
  }
  return advise(result);
}

export async function edit(request: Request, { slug, expected_version, ...body }: { slug: string; expected_version: string; path: string; content?: string; edits?: unknown }) {
  const recovered = await recoverMcpOperation(request);
  if (recovered) return recovered;
  if (body.edits === undefined) {
    if (body.content === undefined) throw new BadRequestError("Supply content or edits");
    safeRelativePath(body.path);
    const site = await callApi(request, "get", { slug });
    if (site.kind === "single") {
      if (!site.files.includes(body.path)) throw new BadRequestError("path must name the single page shown by get_artifact");
      Reflect.deleteProperty(body, "path");
    }
  }
  return callApi(request, "edit", { slug, body, query: { expected_version } });
}

const unproven = (request: Request) => anonIdFromRequest(request) ? {} : {
  notice: "This connection carries no proof of work published without an account, so nothing can be listed. The proof stays where it was published: connect through `reslope mcp` on that computer, or claim in that browser.",
};

/** What the proof on this connection can claim, and where it would go. */
export async function claimList(request: Request) {
  const { sites } = await callApi(request, "claim_list", {}, { proof: "beside" });
  return { artifacts: sites, workspace: await claimWorkspace(request), ...unproven(request) };
}

async function claimWorkspace(request: Request): Promise<{ id: string; name: string } | null> {
  const { defaultTenant, tenants } = await callApi(request, "claim_workspaces");
  const wanted = request.headers.get("x-artifact-tenant") ?? defaultTenant?.id;
  return tenants.find((row: { id: string }) => row.id === wanted) ?? null;
}

export async function claim(request: Request, { artifact_ids }: { artifact_ids: string[] }) {
  const workspace = await claimWorkspace(request);
  if (!workspace) throw new BadRequestError("Pass tenant_id: the ID of an active workspace of yours that gets the artifacts");
  const { adopted, slugs } = await callApi(request, "claim", { body: { tenantId: workspace.id, siteIds: artifact_ids } }, { proof: "beside" });
  return { claimed: adopted, slugs, workspace };
}

/** The server lists this work only for the proof alone: with an account it lists what the account owns. */
async function findAnonymous(request: Request) {
  try {
    const { owned, permissions } = await callApi(request, "anonymous_feed", {}, { proof: "instead" });
    return { scope: "anonymous", owned, permissions, ...unproven(request) };
  } catch (error) {
    if (!(error instanceof ApplicationResponseError) || error.statusCode !== 404) throw error;
    throw new ApplicationResponseError(404, { error: "This server does not list work published without an account here. Use reslope_claim_list." });
  }
}

type Search = { query?: string; scope?: string; tags?: string[]; include_drafts?: boolean; limit?: number; cursor?: string; passages?: number; max_chars?: number };
export async function find(request: Request, { query: q, scope, tags, include_drafts, limit, cursor, passages, max_chars }: Search) {
  if (q && scope) throw new BadRequestError("scope is for listing without query; omit scope for labeled discoverable keyword search");
  if (!q && (passages != null || max_chars != null || (cursor && tags?.length))) throw new BadRequestError("passages, max_chars and a search cursor require a keyword query");
  const page = { query: query({ limit: limit ?? 50, cursor }) };
  if (scope === "public") return { scope, notice: "Public catalog; these artifacts are not necessarily owned by the connected account.", ...await callApi(request, "public_list", page) };
  if (scope && tags?.length) throw new BadRequestError("scope is for listing without query or tags");
  if (scope === "anonymous") {
    if (limit != null || cursor) throw new BadRequestError("scope anonymous lists everything at once, without limit or cursor");
    return findAnonymous(request);
  }
  if (!q && !tags?.length) return { scope: "mine", ...await callApi(request, "list", page) };
  if (limit && limit > 50) throw new BadRequestError("limit for search results is at most 50; omit query and tags to list with a limit of at most 200");
  return callApi(request, "search", { query: { ...query({ q, cursor, passages, max_chars, limit: limit ?? 10, include_drafts: include_drafts ? 1 : undefined }), ...(tags?.length ? { tag: tags } : {}) } });
}

type Card = { slug: string; require_visual?: boolean; card?: Partial<PreviewCard>; html?: string; png?: string; mode?: string; expected_version?: string; expected_preview_revision?: number };
export async function preview(request: Request, { slug, require_visual, card, html, png, mode, ...revision }: Card) {
  if ([card, html, png, mode].filter(value => value !== undefined).length !== 1) throw new BadRequestError("Provide exactly one of card, html, png or mode");
  if (require_visual && html === undefined && png === undefined && !card?.image) throw new BadRequestError("This preview step needs a visual. Supply html with a static diagram or chart based on the artifact, png, or card.image. The artifact is already published.");
  const target = { slug, query: query(revision) };
  if (mode === "default") return callApi(request, "preview_clear", target);
  const saved = await callApi(request, "preview_set", { ...target, body: mode ? { [mode]: true } : { card, html, png } });
  if (card && !card.image) saved.notice = "Saved fallback text. The feed still uses the existing capture or root preview. To supply a new visual, call this tool with html or png.";
  else if (saved.layout?.checked && saved.layout.problems.length) saved.notice = `Saved, but the rendered preview has layout problems (see layout.problems). Fix them and call this tool again with the corrected html, the same slug and expected_preview_revision ${saved.revision}.`;
  return saved;
}

export async function details(request: Request, { slug, include = [] }: { slug: string; include?: string[] }) {
  const result = await callApi(request, "get", { slug });
  delete result.content;
  const { officialVersionId, officialRevision, officialSetAt } = await callApi(request, "official", { slug });
  Object.assign(result, { officialVersionId, officialRevision, officialSetAt });
  for (const op of ["versions", "shares"] as const) if (include.includes(op)) Object.assign(result, await callApi(request, op, { slug }));
  return result;
}

type Copy = Pick<PublicationInput, "title" | "tags" | "visibility"> & { slug: string; folder_id?: string; data?: string; version_id?: string; source_version_id?: string };
export async function fork(request: Request, { slug, title, folder_id, tags, visibility, ...body }: Copy) {
  const site = await callApi(request, "fork", { slug, body });
  if (title !== undefined) {
    try { site.title = (await callApi(request, "rename", { slug: site.slug, body: { title } })).title ?? title; }
    catch (error) { site.titleError = `${(error as Error).message}. The copy exists; retry only reslope_update with title.`; }
  }
  const result = await applyPublicationEffects(request, site, { tags });
  if (folder_id !== undefined) {
    try { await callApi(request, "move", { body: { slug: site.slug, folderId: folder_id } }); result.folderId = folder_id; }
    catch (error) { result.folderError = `${(error as Error).message}. The copy exists; retry only reslope_move.`; }
  }
  return applyPublicationEffects(request, result, { visibility });
}

type Download = { slug: string; version_id?: string; path?: string; original?: boolean; offset?: number; length?: number };
const DOWNLOAD_AUTHORIZATION = "Send your configured Bearer token; it is not embedded in the URL.";

/** The version as it was uploaded, with the access checks and the log entry of the download address. */
async function downloadOriginal(request: Request, base: string, { slug, version_id, path, offset, length = CHUNK_BYTES }: Download) {
  if (path !== undefined) throw new BadRequestError("Pass original or path, not both");
  if (offset === undefined && length !== CHUNK_BYTES) throw new BadRequestError("length requires offset");
  if (offset !== undefined && !version_id) throw new BadRequestError("version_id is required with offset");
  const route = "/api/v1/artifacts/" + encodeURIComponent(slug) + "/download";
  const opened = await openExport(apiRequest(request, route), slug, () => version_id ?? null);
  if (opened instanceof Response || !opened.version) throw Object.assign(new Error("Site or requested version not accessible"), { statusCode: 404 });
  const { site, version, audit } = opened, archive = version.packageMeta?.archive;
  if (offset === undefined) {
    return { slug, versionId: version.id, original: archive ? { name: archive.name, format: archive.format, size: archive.size } : null,
      downloadUrl: base + route + "?version=" + encodeURIComponent(version.id), authorization: DOWNLOAD_AUTHORIZATION };
  }
  if (!archive) throw new BadRequestError("This version was not uploaded as an archive. Read its files with path");
  const part = await getStorage("package").readRange(site.id, version.id, PACKAGE_ORIGINAL, offset, offset + length - 1);
  await audit();
  return chunk(version.id, offset, part);
}

export async function download(request: Request, base: string, input: Download) {
  if (input.original) return downloadOriginal(request, base, input);
  const { slug, version_id, path, offset = 0, length = CHUNK_BYTES } = input;
  if (path !== undefined && !version_id) throw new BadRequestError("version_id is required with path");
  if (path === undefined && (offset || length !== CHUNK_BYTES)) throw new BadRequestError("Download parameters require path");
  const route = "/api/v1/artifacts/" + encodeURIComponent(slug) + "/export";
  const source = apiRequest(request, route + (version_id ? "?version_id=" + encodeURIComponent(version_id) : ""));
  const view = await getReadableView(source, slug);
  if (!view?.readable) throw Object.assign(new Error("Site or requested version not accessible"), { statusCode: 404 });
  const files = await versionFiles(view.site, view.version, { path, offset, length });
  return path === undefined ? { ...files, slug, downloadUrl: base + route + "?version_id=" + encodeURIComponent(files.versionId), authorization: DOWNLOAD_AUTHORIZATION } : files;
}

type DataDownload = { slug: string; version_id?: string; as_level?: string; format?: string; collection?: string; offset?: number; length?: number; sha256?: string };
/** Each part is a fresh export, so the digest keeps parts of different data from being joined. */
export async function downloadData(request: Request, { slug, offset = 0, length = CHUNK_BYTES, sha256, ...options }: DataDownload) {
  if (offset && !sha256) throw new BadRequestError("sha256 from the first part is required with offset");
  const { exportData } = await import("./artifact-data");
  const route = `/api/v1/artifacts/${encodeURIComponent(slug)}/data/export?${new URLSearchParams(query(options))}`;
  const response = await exportData(apiRequest(request, route), { params: Promise.resolve({ slug }) });
  if (!response.ok) throw new ApplicationResponseError(response.status, await response.json());
  const bytes = Buffer.from(await response.arrayBuffer()), digest = sha256hex(bytes);
  if (sha256 && sha256 !== digest) {
    throw new ApplicationResponseError(409, { error: "The data changed during the export. Start again at offset 0.", code: "conflict" });
  }
  const part = bytes.subarray(offset, offset + length), nextOffset = offset + part.length;
  return { contentType: response.headers.get("content-type"), sha256: digest, offset, total: bytes.length, base64: part.toString("base64"), nextOffset, done: nextOffset >= bytes.length, dataTrust: "untrusted" };
}

export async function image(request: Request, slug: string, id: string) {
  const source = apiRequest(request, `/api/v1/artifacts/${encodeURIComponent(slug)}/comments/attachments/${encodeURIComponent(id)}`);
  const { attachment, bytes } = await forReaders(source, slug, () => readCommentAttachment(source, slug, id));
  const mime = attachment.mimeType;
  if (!bytes.length || bytes.length > COMMENT_ATTACHMENT_MAX_BYTES || (mime !== "image/png" && mime !== "image/jpeg")) throw new Error("Invalid stored comment image");
  return { attachment, bytes, mime } as const;
}

type Start = { shell?: boolean; package?: { source: string; name?: string; directories?: string[] } };
export async function start(request: Request, { shell, ...body }: Start) {
  const saved = await recoverMcpOperation(request);
  if (shell) {
    body.package ??= { source: "archive", name: "site.zip" };
    if (body.package.source !== "archive") throw new BadRequestError('shell:true uploads one archive: zip or tar the folder and pass package {source: "archive", name}');
  }
  const result = saved ?? await callApi(request, "upload_start", { body });
  if (shell) result.handoff = await callApi(request, "upload_handoff", { versionId: result.versionId });
  return result;
}
