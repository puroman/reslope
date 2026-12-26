import { isUtf8 } from "node:buffer";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { extractZip, fileBlob, inspect, oneShotLimit, preflightTree, totalSize, zipFiles, type WalkedFile } from "./archive.js";
import { ApiError, type AccessLevel, type CapabilityDeclaration, type CreatedSite, type PackageInput, type PublicationSource,
  type ReslopeClient, type SharePolicy, type ShareResult, type SiteInfo, type VersionResult } from "./client.js";
import { t } from "./i18n.js";
import { CliError, EXIT } from "./outcome.js";
import { recovery, type Journal } from "./recovery.js";
import { isInlineUploadRejection, supportsChunkedSingleFile } from "./upload-contract.js";

export interface UpdateOptions {
  operationKey?: string; official?: boolean; capabilities?: CapabilityDeclaration;
  visibility?: AccessLevel; description?: string; expectedVersion?: string;
  onProgress?: (line: string) => void;
}
export interface PublishOptions extends Omit<UpdateOptions, "expectedVersion"> {
  title?: string; draft?: boolean; share?: SharePolicy | false;
}
type Route = "paste" | "file" | "zip" | "chunked";
type Options = PublishOptions & UpdateOptions & { slug?: string; package?: PackageInput };
type Transfer = { site: CreatedSite | VersionResult; route: Route; replayed: boolean };
export interface PublishOutcome {
  site: CreatedSite | VersionResult; siteUrl: string; readerUrl: string; route: Route;
  share?: ShareResult; shareError?: string; replayed?: boolean;
}

/** Nobody can tell whether something was published, so only a person who looks can go on. */
export class UnknownOutcomeError extends Error {}
const unknown = () => new UnknownOutcomeError(t("This server cannot confirm the previous publication outcome. Inspect the artifact before starting a new operation; upgrade the server for automatic recovery."));

export const mb = (bytes: number) => bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + "MB" : Math.max(1, Math.round(bytes / 1024)) + "KB";

async function finish(client: ReslopeClient, transfer: Transfer, policy?: SharePolicy | false): Promise<PublishOutcome> {
  const siteUrl = client.absolute(transfer.site.url);
  const result: PublishOutcome = { ...transfer, siteUrl, readerUrl: siteUrl };
  if (policy) {
    try {
      result.share = await client.createShare(transfer.site.slug, { policy, source: "publish" });
      result.readerUrl = result.share.url;
    } catch (error) { result.shareError = error instanceof Error ? error.message : String(error); }
  }
  return result;
}

export async function publishHtml(client: ReslopeClient, html: string, opts: PublishOptions = {}) {
  const root = await mkdtemp(join(tmpdir(), "artifact-html-"));
  const file = { absPath: join(root, "index.html"), size: Buffer.byteLength(html), relpath: "index.html" };
  try {
    await writeFile(file.absPath, html, { mode: 0o600 });
    return finish(client, await transfer(client, [file], opts, "paste"), opts.share);
  } finally { await rm(root, { recursive: true, force: true }); }
}

export async function publishPath(client: ReslopeClient, target: string, opts: PublishOptions = {}) {
  return finish(client, await sendPath(client, target, opts), opts.share);
}

export async function updateFromPath(client: ReslopeClient, slug: string, target: string, opts: UpdateOptions = {}): Promise<VersionResult> {
  const current = await client.getSite(slug);
  const { site } = await sendPath(client, target, { ...opts, slug }, current);
  return { ...site, kind: current.kind } as VersionResult;
}

async function sendPath(c: ReslopeClient, target: string, opts: Options, current?: SiteInfo): Promise<Transfer> {
  const limits = await c.uploadLimits();
  const shape = await inspect(target, limits.packagePaths === 1 && (!current || current.kind === "folder"));
  const { slug, onProgress: say } = opts;
  const size = shape.size, large = size > oneShotLimit();
  const name = shape.type === "dir" ? "" : shape.name;
  const file = shape.type === "dir" ? shape.files[0] : { absPath: shape.file, relpath: name, size };
  if (current?.kind === "single") {
    if (shape.type !== "html" && !(shape.type === "dir" && shape.files.length === 1 && file.relpath.endsWith(".html")))
      throw new Error(t("{slug} is a single-page site: give it one .html file", { slug: current.slug }));
    say?.(t("replacing the page from {name}", { name: basename(file.absPath) }));
    return transfer(c, [{ ...file, relpath: "index.html" }], opts, "file", true);
  }
  if (current?.kind === "document" && shape.type !== "document")
    throw new Error(t("{slug} is a document site: give it a pdf/pptx/ppt/docx/doc file", { slug: current.slug }));
  if (current?.kind === "folder" && (shape.type === "html" || shape.type === "document")) {
    const { id, fileCount, packageMeta: meta } = current.version;
    if (shape.type !== "html" || current.files?.length !== 1 || current.files[0] !== name || fileCount !== 1 ||
        (meta && (meta.source !== "folder" || meta.ignored?.length)))
      throw new Error(t("{slug} is a file-tree site: give it a directory or a zip", { slug: current.slug }));
    return transfer(c, [file], { ...opts, expectedVersion: opts.expectedVersion ?? id,
      package: meta && { source: "folder", directories: meta.directories } }, "chunked");
  }
  if (shape.type === "html" || shape.type === "document") {
    if (large && shape.type === "document" && !supportsChunkedSingleFile(name))
      throw new Error(t("Office documents over the one-shot limit must be converted to PDF first"));
    if (!large) say?.(slug ? t("uploading {name}", { name }) : t("uploading {name} ({size})", { name, size: mb(size) }));
    else if (!slug) say?.(t("large {kind} ({size}): chunked upload", { kind: shape.type === "html" ? "HTML" : "PDF", size: mb(size) }));
    return transfer(c, [file], opts, "file");
  }
  if (limits.packageUploads) {
    if (shape.type === "dir") return transfer(c, shape.files, { ...opts, package: { source: "folder", directories: shape.directories ?? [] } }, "chunked");
    if (size > (limits.archiveMaxBytes ?? 100 * 1048576)) throw new Error(t("Archive exceeds the server archive size limit"));
    return transfer(c, [{ ...file, relpath: "original" }], { ...opts, title: opts.title ?? name, package: { source: "archive", name } }, "chunked");
  }
  if (shape.type === "archive") throw new Error(t("This server does not support package uploads; upgrade the server first"));
  if (shape.type === "dir") {
    const { files, skipped = [] } = shape;
    preflightTree(files, limits);
    if (!slug && skipped.length) say?.(t("skipped {n} path(s) the platform would refuse: {list}", { n: skipped.length, list: skipped.slice(0, 5).join(", ") + (skipped.length > 5 ? ", …" : "") }));
    say?.(t(large ? "{n} files, {size}: chunked upload" : "zipping {n} files ({size})", { n: files.length, size: mb(size) }));
    return transfer(c, files, opts, "zip");
  }
  if (slug || !large) say?.(slug ? t("uploading {name}", { name }) : t("uploading {name} ({size})", { name, size: mb(size) }));
  const { files, skipped, cleanup } = await extractZip(shape.file, limits);
  try {
    if (skipped.length) say?.(t("skipped {n} hidden or excluded ZIP path(s): {list}", { n: skipped.length, list: skipped.slice(0, 5).join(", ") }));
    return await transfer(c, files, opts, large && !slug ? "chunked" : "zip");
  } finally { await cleanup(); }
}

function missing(error: unknown) {
  if (error instanceof ApiError && error.code === "site_not_found")
    throw new Error(t("Published artifact is no longer available; inspect it before using a new --operation-key to publish again"));
  if (!(error instanceof ApiError && error.status === 404)) throw error;
  return error;
}

// Check both operation keys even when the local journal was lost. `strict` is for a commit that another machine may have sent.
async function previous(c: ReslopeClient, j: Journal, route: Route, { slug, onProgress: say }: Options, strict = false): Promise<Transfer | undefined> {
  for (const [suffix, tried] of [["inline", j.inlineAttempted], ["commit:" + j.generation, j.commitAttempted]] as const) {
    const answered = await c.operationStatus(j.id + ":" + suffix).catch(error => {
      if (missing(error).code !== "operation_not_found" && (tried || strict)) throw unknown();
    });
    if (answered === undefined) continue;
    const { status, result } = answered ?? {};
    if (status === "running") throw new Error(t("The previous publication is still running; retry later with the same files"));
    if (status === "completed" && result?.slug && result.versionId) {
      // The record of this machine would have refused it. Without one, only the result shows what the key was used for.
      if (slug && result.slug !== slug) throw new CliError(t("This --operation-key was already used for another artifact, {other}. This attempt published nothing to {slug}. Choose a new --operation-key", { other: result.slug, slug }), EXIT.changed, { code: "idempotency_conflict" });
      // The server saves the access only with a first publication.
      if (!slug && result.visibility === undefined) throw new CliError(t("This --operation-key was already used to update {other}. This attempt published nothing. Choose a new --operation-key", { other: result.slug }), EXIT.changed, { code: "idempotency_conflict" });
      say?.(t("Recovered the previously published artifact"));
      return { site: result, replayed: true, route: suffix === "inline" ? route : "chunked" };
    }
    // Retryable means that an attempt ended and published nothing. Any other answer says nothing, which matters once something was sent.
    if (status !== "retryable" && (tried || j.versionId)) throw unknown();
  }
  if (j.result) throw new UnknownOutcomeError(t("The server cannot verify the cached publication; inspect the artifact before using a new --operation-key"));
}

async function transfer(c: ReslopeClient, files: WalkedFile[], opts: Options, route: Route, page = false): Promise<Transfer> {
  const { operationKey, title, slug, expectedVersion, official, draft, visibility, description, capabilities, onProgress: say } = opts;
  // Property order is part of the fingerprint persisted by installed clients.
  const state = c.authenticated || c.anonymous ? await recovery(c, files, {
    operationKey, title, slug, expectedVersion, official, draft, package: opts.package,
    visibility, description: visibility ? description : undefined, capabilities,
  }) : undefined;
  const j = state?.journal;
  const keyed = <T>(suffix: string, send: () => Promise<T>) => j ? c.withOperation(j.id + ":" + suffix, send) : send();
  const read = async (file: WalkedFile) => (state?.sources.get(file.relpath) ?? await fileBlob(file.absPath, file.root)).bytes();
  const publish = (source: PublicationSource) => c.completePublication({ ...source, slug, expected_version: expectedVersion,
    title, description, official, draft, capabilities, visibility: visibility! }, say);
  const commit = (id: string, asyncPackage: boolean) => keyed("commit:" + (j?.generation ?? 0), () => {
    if (visibility) return publish({ upload_id: id });
    if (asyncPackage) return c.commitPackage(id, title, expectedVersion, official, say, capabilities, draft);
    return c.commitUpload(id, title, expectedVersion, official, capabilities, draft);
  });

  async function inline(kind: Route, compact: boolean) {
    if (kind === "zip") {
      const zip = await zipFiles(files, read);
      return slug ? c.replaceWithZip(slug, zip, expectedVersion, official, capabilities) : c.createZip(zip, title, official, capabilities, draft);
    }
    const file = files[0], bytes = Buffer.from(await read(file));
    if (kind === "paste") {
      const html = bytes.toString();
      return visibility ? publish({ html }) : c.createPaste(html, title, official, capabilities, draft);
    }
    if (visibility) {
      const encoding = compact && isUtf8(bytes) ? "utf8" : "base64";
      return publish({ files: [{ path: file.relpath, content: bytes.toString(encoding), encoding }] });
    }
    if (!slug) return c.createFile(file.relpath, bytes, title, official, capabilities, draft);
    if (page && !official) return c.edit(slug, { content: bytes.toString(), capabilities }, expectedVersion);
    return c.replaceWithFile(slug, basename(file.absPath), bytes, expectedVersion, official, capabilities);
  }

  /** The server repeats the access it saved then, and its operation status has none. Somebody may have changed it since, so this only looks. */
  async function asItIs({ site, ...rest }: Transfer): Promise<Transfer> {
    const now = await c.getVisibility(site.slug).catch(() => undefined), access = now?.access ?? now?.visibility, unconfirmed: string[] = [];
    if (!site.visibilityError && access !== visibility) unconfirmed.push(access === undefined ? t("the access could not be read")
      : t("the main link is {access} now, not {visibility}: somebody may have changed it", { access, visibility: visibility! }));
    if (description !== undefined && site.description === undefined && !site.descriptionError) unconfirmed.push(t("it is not known whether the description was saved"));
    return { ...rest, site: { ...site, visibility: now?.visibility, access, unconfirmed } as VersionResult };
  }

  async function run(): Promise<Transfer> {
    const limits = await c.uploadLimits();
    const asyncPackage = !!opts.package && limits.asyncPackages === 1;
    if (j?.versionId && visibility && j.commitAttempted) {
      try { return { site: await commit(j.versionId, asyncPackage), replayed: true, route: "chunked" }; }
      // The server has neither a result for the key nor the upload. What follows finds out why. A 409 stops here: the key was used for something else since.
      catch (error) { if (!(error instanceof ApiError && error.status === 404) || error.code === "site_not_found") throw error; }
    }
    if (j?.versionId && asyncPackage) {
      const job = await c.packageStatus(j.versionId).catch(error => { missing(error); });
      if (job && job.status !== "uploading") {
        if (job.status === "failed" && job.retryable) await c.retryPackage(j.versionId);
        return { site: await c.waitForPackage(j.versionId, say), route: "chunked", replayed: true };
      }
    }
    if (j && !visibility) {
      const found = await previous(c, j, route, opts);
      if (found) return found;
    }
    const fits = totalSize(files) <= oneShotLimit() && !(visibility && route === "zip");
    const kind = j?.publicationInline ?? (fits ? route : "chunked");
    if (!j?.versionId && kind !== "chunked") {
      const replayed = !!j?.inlineAttempted;
      const compact = !!visibility && kind === "file" && (replayed ? !!j?.compactHtml :
        /\.html?$/i.test(files[0].relpath) && Math.ceil(files[0].size / 3) * 4 > oneShotLimit());
      await state?.save({ inlineAttempted: true, publicationInline: visibility && kind !== "zip" ? kind : undefined, compactHtml: compact || undefined });
      try { return { site: await keyed("inline", () => inline(kind, compact)), route: kind, replayed }; }
      catch (error) {
        if (!(error instanceof ApiError && isInlineUploadRejection(error.status, error.body))) throw error;
        say?.(t("The server rejected the inline body before publication; switching to file uploads"));
      }
    }
    if (!opts.package) preflightTree(files, limits);
    if (j?.versionId) {
      try {
        const status = await c.uploadStatus(j.versionId);
        const remote = new Map(status.files.map(f => [f.relpath, f]));
        j.done = files.filter(f => {
          const saved = remote.get(f.relpath);
          return saved?.bytes === f.size && saved.sha256 === state!.hashes.get(f.relpath);
        }).map(f => f.relpath);
      } catch (error) {
        // Another machine can have used a key that a person gave. Only the server's own answers show that nothing was and nothing will be published.
        const strict = !!j.commitAttempted || !!operationKey;
        if (missing(error).code !== "upload_not_found" && strict) throw unknown();
        // A result is saved before its upload goes, so this comes second.
        const found = await previous(c, j, route, opts, strict);
        if (found) return found;
        // The receipt of an upload that expired stays, and leads everybody with this key to the next round. After a cancellation the round
        // is free, or somebody has opened a replacement: the keyed start below joins it. Without a clear answer nothing is sent.
        const start = await c.operationStatus(`${j.id}:start:${j.generation}`).catch(error => { if (missing(error).code !== "operation_not_found") throw unknown(); return { status: "retryable", result: undefined }; });
        const opened = start?.result?.versionId;
        if (start?.status === "completed" ? !opened : start?.status !== "running" && start?.status !== "retryable") throw unknown();
        const generation = opened === j.versionId ? j.generation + 1 : j.generation;
        await state!.save({ versionId: undefined, generation, commitAttempted: false, done: [] });
      }
    }
    let id = j?.versionId;
    if (!id) {
      const opened = await keyed("start:" + (j?.generation ?? 0), () => c.openUpload({ title, slug, package: opts.package }));
      id = opened.versionId;
      await state?.save({ versionId: id });
    }
    for (const [i, file] of files.entries()) {
      const { relpath, absPath, size } = file;
      if (!j?.done.includes(relpath)) {
        const source = state?.sources.get(relpath) ?? await fileBlob(absPath, file.root);
        try {
          if (opts.package?.source === "archive" && limits.archiveChunks === 1)
            await c.uploadArchiveChunks(id, source, (bytes, total) => say?.(t("  Uploaded {bytes} / {total}", { bytes: mb(bytes), total: mb(total) })));
          else await c.uploadFile(id, relpath, source);
        } catch (error) {
          // The key can have opened an upload that another machine has published since.
          const found = j && error instanceof ApiError && error.status === 404 && await previous(c, j, route, opts);
          if (found) return found;
          throw error;
        }
        j?.done.push(relpath);
        await state?.save();
      }
      say?.(t("  {index}/{count} {relpath} ({size})", { index: i + 1, count: files.length, relpath, size: mb(size) }));
    }
    await state?.save({ commitAttempted: true });
    return { site: await commit(id, asyncPackage), route: "chunked", replayed: false };
  }

  try {
    const found = await run();
    // Another machine can have used the key, so with one even a first answer can be a repeated one.
    const result = visibility && (found.replayed || operationKey) ? await asItIs(found) : found;
    await state?.save({ result: result.site as VersionResult });
    return result;
  } catch (error) {
    await state?.failed(error);
    throw error;
  } finally { await state?.release(); }
}
