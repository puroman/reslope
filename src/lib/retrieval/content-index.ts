import type { Site, Version } from "@/lib/types";
import { createHash } from "node:crypto";
import { config, retrievalLimits } from "@/lib/config";
import { rbacQuery } from "@/lib/db";
import {
  CONTENT_EXTRACTOR_VERSION, getContentTextBody, getContentTextInfo, listSitesNeedingContentIndex, pruneContentTexts,
  readContentIndex, readContentMetadata, replaceContentIndex, sameContentPolicy, writeContentIndex,
  type ContentFile, type ContentIndexPolicy, type ContentIndexResult, type ContentMetadata, type ContentText,
} from "@/lib/db-content-index";
import { getSite, getVersion } from "@/lib/db-sites";
import type { RbacQuery } from "@/lib/rbac-store";
import { afterResponse } from "@/lib/deferred-work";
import { cutText, tokenize, TSVECTOR_BUDGET_BYTES } from "./tokens";
import { getStorage, safeRelativePath } from "@/lib/storage";
import {
  decodeTokenText, documentTextPath, extractFile, extractionGate, extractorFor, isDocumentExtractor,
  isExtractablePath, MAX_DOCUMENT_BYTES, replaceLongBase64Runs, TEXT_EXTENSIONS, type Extractor,
} from "./extract";

type FileReceipt = { relpath: string; bytes: number; sha256?: string };
type CopySource = { siteId: string; versionId: string };
export interface ContentIndexHints {
  uploads?: readonly FileReceipt[];
  copy?: CopySource;
  changed?: readonly string[];
}
type ContentIndexCause = ({ versionId: string } & ContentIndexHints) | "metadata";

const HASH_CHUNK_BYTES = 1024 * 1024;

function indexPolicy(): ContentIndexPolicy {
  return { extractorVersion: CONTENT_EXTRACTOR_VERSION, textLimit: retrievalLimits.textChars, artifactLimit: retrievalLimits.artifactChars };
}

function sha256(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function textHash(digest: string, type: Extractor | "meta", policy: ContentIndexPolicy): string {
  return sha256(JSON.stringify([digest, type, policy.extractorVersion, policy.textLimit]));
}

function distinctTokens(body: string): { tokens: string; truncated: boolean } {
  const tokens: string[] = [];
  let remaining = TSVECTOR_BUDGET_BYTES;
  let truncated = false;
  for (const token of new Set(tokenize(decodeTokenText(body), { maxWordChars: 40 }))) {
    if (token.length > 2046 || token.length > remaining) {
      truncated = true;
      continue;
    }
    remaining -= token.length;
    tokens.push(token);
  }
  return { tokens: tokens.join(" "), truncated };
}

function makeText(hash: string, raw: string, max: number, incomplete = false): ContentText {
  const stored = replaceLongBase64Runs(raw);
  const body = Buffer.from(cutText(stored, max).replaceAll("\0", "\uFFFD")).toString("utf8");
  const terms = distinctTokens(body);
  return { hash, body, chars: body.length, tokens: terms.tokens, truncated: incomplete || body.length < stored.length || terms.truncated };
}

function selectedPaths(site: Site, version: Version, files: string[]): string[] {
  if (site.kind === "document") {
    const document = documentTextPath(files);
    return document === undefined ? [] : [document];
  }
  const entry = version.packageMeta ? files.find(file => TEXT_EXTENSIONS.test(file)) : version.entry;
  return [...(entry ? [entry] : []), ...files.filter(path => path !== entry && isExtractablePath(path)).sort()];
}

async function collectFiles(
  site: Site, version: Version, policy: ContentIndexPolicy, cause: ContentIndexCause,
  texts: Map<string, ContentText>,
): Promise<ContentFile[] | null> {
  const prior = await readContentIndex(site.id);
  const priorFiles = prior?.files.filter(file => file.kind === "file");
  if (prior?.versionId === version.id && sameContentPolicy(prior.policy, policy) &&
      priorFiles?.every(file => file.chars === file.textChars)) return priorFiles;
  const copy = typeof cause === "object" ? cause.copy : undefined;
  const base = copy && (copy.siteId === site.id ? prior : await readContentIndex(copy.siteId));
  const copied = new Map(base && base.versionId === copy?.versionId
    ? base.files.filter(file => file.kind === "file").map(file => [file.path, file])
    : []);
  const changed = new Set(typeof cause === "object" ? cause.changed : []);
  const receipts = new Map(typeof cause === "object" ? cause.uploads?.map(file => [file.relpath, file]) : undefined);
  const storage = getStorage(version.packageMeta ? "package" : "website");
  const listed = version.packageMeta?.files.map(file => file.path) ?? await storage.list(site.id, version.id);
  if (!listed.length && version.fileCount > 0) throw new Error("Version files are unavailable");

  const files: ContentFile[] = [];
  let remaining = policy.artifactLimit;
  candidates: for (const candidate of selectedPaths(site, version, listed)) {
    if (!remaining) break;
    const path = safeRelativePath(candidate, version.packageMeta ? "package" : "website");
    const isDocument = site.kind === "document";
    const type = extractorFor(path);
    const documentFile = isDocumentExtractor(type);
    const copiedFile = changed.has(path) ? undefined : copied.get(path);
    const receipt = receipts.get(path);
    const storedDigest = copiedFile?.digest ?? await storage.fileDigest?.(site.id, version.id, path);
    const total = copiedFile?.bytes ?? await storage.sizeOf(site.id, version.id, path);
    if (documentFile && total !== null && total > MAX_DOCUMENT_BYTES) continue candidates;
    let digest = storedDigest ?? (receipt?.bytes === total ? receipt.sha256 : undefined);
    const maxRead = documentFile ? MAX_DOCUMENT_BYTES : Math.min(MAX_DOCUMENT_BYTES, policy.textLimit * 4);
    const read = (start: number, end: number) => storage.readRange(site.id, version.id, path, start, end);
    let prefix;
    if (!digest) {
      prefix = await read(0, maxRead - 1);
      if (documentFile && prefix.total > MAX_DOCUMENT_BYTES) continue candidates;
      const hash = createHash("sha256").update(prefix.bytes);
      for (let offset = prefix.bytes.length; offset < prefix.total;) {
        const chunk = await read(offset, Math.min(prefix.total, offset + HASH_CHUNK_BYTES) - 1);
        if (!chunk.bytes.length || chunk.total !== prefix.total) throw new Error("Version file changed during indexing");
        hash.update(chunk.bytes);
        offset += chunk.bytes.length;
      }
      digest = hash.digest("hex");
    }

    let hash = textHash(digest, type, policy);
    const retainedHash = clippedHash(hash, remaining);
    const retained = copiedFile?.hash === retainedHash ? { chars: copiedFile.chars } : undefined;
    if (retained) hash = retainedHash;
    const previous = copiedFile?.hash === hash ? { chars: copiedFile.textChars } : undefined;
    let text = texts.get(hash);
    const known = text ?? previous ?? retained ?? await getContentTextInfo(hash);
    if (!known) {
      prefix ??= await read(0, maxRead - 1);
      if (documentFile && prefix.total > MAX_DOCUMENT_BYTES) continue candidates;
      try {
        const extracted = await extractFile(type, prefix.bytes);
        text = makeText(hash, extracted.body, policy.textLimit, extracted.truncated || prefix.bytes.length < prefix.total);
      } catch {
        console.warn("[content-index] document extraction failed", { siteId: site.id, versionId: version.id });
        text = makeText(hash, "", policy.textLimit, true);
      }
      texts.set(hash, text);
    }

    let chars = text?.chars ?? known?.chars ?? 0;
    if (retained) {
      remaining = 0;
    } else if (chars > remaining) {
      const body = text?.body ?? await getContentTextBody(hash);
      if (body === null) return null; // GC raced a cache hit. Rebuild against the current cache.
      const clipped = makeText(retainedHash, body, remaining, true);
      texts.set(clipped.hash, clipped);
      hash = clipped.hash;
      chars = clipped.chars;
      remaining = 0;
    } else {
      remaining -= chars;
    }
    const bytes = prefix?.total ?? total;
    if (bytes === null) throw new Error("Version file size is unavailable");
    files.push({ kind: "file", path, hash, digest, bytes, chars, gate: extractionGate(path, isDocument) });
  }
  return files;
}

function clippedHash(hash: string, chars: number): string {
  return sha256(JSON.stringify([hash, chars]));
}

async function buildIndex(siteId: string, cause: ContentIndexCause): Promise<ContentIndexResult> {
  const site = await getSite(siteId);
  if (!site || site.deletedAt !== null || !site.currentVersionId) return "stale";
  const versionId = typeof cause === "object" ? cause.versionId : site.currentVersionId;
  if (versionId !== site.currentVersionId) return "stale";
  const version = await getVersion(versionId);
  if (!version || version.siteId !== siteId) return "stale";
  const policy = indexPolicy();
  const texts = new Map<string, ContentText>();
  const files = await collectFiles(site, version, policy, cause, texts);
  if (!files) return "retry";

  const metadata = await readContentMetadata(siteId);
  if (!metadata) return "stale";
  addMetadata(files, texts, policy, metadata);

  return writeContentIndex({ siteId, versionId, policy, metadata, files, texts: [...texts.values()] });
}

function addMetadata(files: ContentFile[], texts: Map<string, ContentText>, policy: ContentIndexPolicy, metadata: ContentMetadata) {
  const raw = [metadata.title, metadata.description, ...metadata.tags].filter(Boolean).join("\n");
  const digest = sha256(raw);
  const hash = textHash(digest, "meta", policy);
  const meta = makeText(hash, raw, policy.textLimit);
  texts.set(hash, meta);
  files.push({ kind: "meta", path: "", hash, digest, bytes: Buffer.byteLength(raw), chars: meta.chars, gate: "text" });
}

export async function refreshContentMetadata(q: RbacQuery, siteId: string): Promise<void> {
  const current = await readContentIndex(siteId, q);
  if (!current) return;
  const metadata = await readContentMetadata(siteId, q);
  if (!metadata) return;
  const files: ContentFile[] = current.files.filter(file => file.kind !== "meta");
  const texts = new Map<string, ContentText>();
  addMetadata(files, texts, current.policy, metadata);
  await replaceContentIndex(q, { siteId, versionId: current.versionId, policy: current.policy, metadata, files, texts: [...texts.values()] });
}

export interface ExtractedFile {
  kind: ContentFile["kind"];
  path: string;
  hash: string;
  body: string;
  truncated: boolean;
}

export async function extractedFiles(
  site: Site, version: Version, sourceAllowed: boolean, target?: Pick<ContentFile, "kind" | "path">,
): Promise<ExtractedFile[]> {
  const policy = indexPolicy();
  async function indexed() {
    return rbacQuery(`SELECT i.site_id, f.kind, f.path, f.hash, f.chars, t.body, t.truncated
      FROM site_index i LEFT JOIN site_files f ON f.site_id=i.site_id AND ($6=1 OR f.gate='text')
        ${target ? "AND f.kind=$7 AND f.path=$8" : ""}
      LEFT JOIN texts t ON t.hash=f.hash
      WHERE i.site_id=$1 AND i.version_id=$2 AND i.indexed_at<>0
        AND i.extractor_version>=$3 AND i.text_limit=$4 AND i.artifact_limit=$5`,
    [site.id, version.id, policy.extractorVersion, policy.textLimit, policy.artifactLimit, Number(sourceAllowed), ...(target ? [target.kind, target.path] : [])]);
  }
  let rows = await indexed();
  if (!rows.length && site.currentVersionId === version.id) {
    await indexCurrentContent(site.id, { versionId: version.id });
    rows = await indexed();
  }
  if (rows.length) return orderExtracted(rows.flatMap(row => row.hash == null ? [] : [{
    kind: row.kind as ContentFile["kind"], path: String(row.path), hash: String(row.hash),
    body: cutText(String(row.body), Number(row.chars)),
    truncated: Boolean(row.truncated) || Number(row.chars) < String(row.body).length,
  }]), version.entry);

  return enqueue(async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const texts = new Map<string, ContentText>();
      const files = await collectFiles(site, version, policy, { versionId: version.id }, texts);
      if (!files) continue;
      const meta = await readContentMetadata(site.id);
      if (meta) addMetadata(files, texts, policy, meta);
      const selected = files.filter(file => (sourceAllowed || file.gate === "text") &&
        (!target || (file.kind === target.kind && file.path === target.path)));
      const result: ExtractedFile[] = [];
      for (const file of selected) {
        const cached = texts.get(file.hash);
        const stored = cached ?? (await rbacQuery("SELECT body, truncated FROM texts WHERE hash=$1", [file.hash]))[0];
        if (!stored) break;
        const body = cutText(String(stored.body), file.chars);
        result.push({ kind: file.kind, path: file.path, hash: file.hash, body,
          truncated: Boolean(stored.truncated) || body.length < String(stored.body).length });
      }
      if (result.length === selected.length) {
        return orderExtracted(result, version.entry);
      }
    }
    throw new Error("Extracted text changed during read");
  });
}

function orderExtracted(files: ExtractedFile[], entry: string) {
  const order = (file: ExtractedFile) => file.kind === "meta" ? 2 : file.path === entry ? 0 : 1;
  return files.sort((a, b) => order(a) - order(b) || (a.path < b.path ? -1 : a.path > b.path ? 1 : a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0));
}

let queue: Promise<unknown> = Promise.resolve();

function enqueue<T>(work: () => Promise<T>): Promise<T> {
  const task = queue.then(work);
  queue = task.catch(() => {});
  return task;
}

export function indexCurrentContent(siteId: string, cause: ContentIndexCause): Promise<ContentIndexResult> {
  return enqueue(async () => {
    const result = await buildIndex(siteId, cause);
    return result === "retry" ? buildIndex(siteId, cause) : result;
  });
}

export function scheduleContentIndex(siteId: string, cause: ContentIndexCause): void {
  afterResponse(() => indexCurrentContent(siteId, cause).catch(error => {
    console.error("[content-index] indexing failed", { siteId, error });
  }));
}

export async function maintainContentIndex({ limit = 20, budgetMs = 20_000 } = {}) {
  const deadline = Date.now() + budgetMs;
  const attempted: string[] = [];
  let indexed = 0, skipped = 0, failed = 0;
  while (Date.now() < deadline) {
    const pending = await listSitesNeedingContentIndex(indexPolicy(), limit, attempted);
    if (!pending.length) break;
    for (const { siteId, versionId } of pending) {
      if (Date.now() >= deadline) break;
      attempted.push(siteId);
      try {
        if (await indexCurrentContent(siteId, { versionId }) === "written") indexed++;
        else skipped++;
      } catch (error) {
        failed++;
        console.error("[content-index] backfill failed", { siteId, error });
      }
    }
  }
  await pruneContentTexts(500);
  const remaining = (await listSitesNeedingContentIndex(indexPolicy(), 1, [])).length;
  return { indexed, skipped, failed, remaining };
}
