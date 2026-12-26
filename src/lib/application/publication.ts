import { createHash } from "node:crypto";
import { archiveFormat, type PackageOptions } from "@reslope/contracts/package-contract";
import { hasAgentPreview } from "@/lib/agent-preview";
import { privateJson, readBodyWithinUploadLimit } from "@/lib/api-http";
import { assertPresentedBearerAlive, AuthError, isAdmin } from "@/lib/auth";
import { getSiteBySlug } from "@/lib/db-sites";
import { BadRequestError } from "@/lib/errors";
import { packageJobStatus, retryPackageJob, updateRecoveredPackageResult } from "@/lib/package-jobs";
import { operationErrorResponse, operationId, operationOwner, OperationError, recoverPublicationOperation } from "@/lib/publish-operation";
import { withRetryAfter } from "@/lib/ratelimit";
import { assertOperationKey } from "@/lib/publishing/operations";
import { assertMutationOrigin } from "@/lib/request-auth";
import { resolveSession } from "@/lib/session";
import { safeRelativePath } from "@/lib/storage";
import { resolveUploadTarget } from "@/lib/upload";
import { ApplicationResponseError, callApi, copyRequestContext, type DispatchOptions } from "./api-dispatch";
import {
  applyPublicationEffects, pendingPublication, publicationInput, writeVisibility,
  type EffectJournal, type PublicationEffects, type PublicationInput,
} from "./publication-effects";
import { publicationPlan } from "./publication-plan";
import { commitUpload } from "./staged-upload";

type Files = NonNullable<PublicationInput["files"]>;
type Result = Record<string, unknown>;

const EFFECTS = ["visibility", "tags", "description", "preview"] as const;
const sha256 = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
const bytesOf = ({ content, encoding }: Files[number]) => Buffer.from(content, encoding === "base64" ? "base64" : "utf8");

/** One page or document publishes as a site. Any other set of files is a package. */
function packageOptions(files: Files | undefined): PackageOptions | undefined {
  if (!files) return;
  const [{ path }] = files, single = files.length === 1;
  if (single && archiveFormat(path)) return { source: "archive", name: path };
  return single && /\.(html?|pdf|docx?|pptx?)$/i.test(path) ? undefined : { source: "folder" };
}

function siteBody({ html, files, title, official, draft, capabilities }: PublicationInput) {
  if ((html === undefined) === (files === undefined)) throw new BadRequestError("Provide exactly one of html or files");
  if (!files) return { mode: "paste", html, title, official, draft, capabilities };
  // Everything that is not a single page or document went another way: see packageOptions.
  const [file] = files;
  safeRelativePath(file.path);
  const form = new FormData();
  // The digest of a keyed request covers the fields in this order, so a retry after an upgrade still matches.
  const fields = { official: official?.toString(), draft: draft?.toString(), capabilities: capabilities && JSON.stringify(capabilities), mode: "file", title };
  for (const [name, value] of Object.entries(fields)) if (value) form.set(name, value);
  form.append("file", new Blob([new Uint8Array(bytesOf(file))]), file.path);
  return form;
}

/** Too large for one request. Nothing was published yet, so the files can go through an upload instead. */
const needsUpload = (error: unknown) => {
  const { statusCode, data } = Object(error) as Partial<ApplicationResponseError>;
  return statusCode === 413 && data?.code === "inline_upload_too_large" && data.effect === "none";
};

async function publishContent(request: Request, input: PublicationInput, dispatch: DispatchOptions | undefined, visibility: PublicationInput["visibility"]) {
  const { slug, title, official, draft, capabilities, expected_version } = input;
  const options = packageOptions(input.files);
  const pinned: Record<string, string> = expected_version ? { expected_version } : {};
  if (!options) {
    try {
      return await callApi(request, slug ? "update" : "publish", { slug, query: pinned, body: siteBody(input) }, dispatch);
    } catch (error) {
      if (!needsUpload(error)) throw error;
    }
  }
  const files: Files = input.files ?? [{ path: "index.html", content: input.html!, encoding: "utf8" }];
  if (!options) resolveUploadTarget(files.map(({ path }) => safeRelativePath(path)));

  // Starting the upload is an operation of its own: with the caller's key it would answer the publication.
  const key = request.headers.get("idempotency-key");
  const open = async (startKey?: string, tries = 1): Promise<Result> => {
    const headers = new Headers(request.headers);
    if (startKey) headers.set("idempotency-key", startKey);
    const starting = copyRequestContext(request, new Request(request.url, { headers, signal: request.signal }));
    const { versionId } = await callApi(starting, "upload_start", { body: { title, slug, package: options } }, dispatch);
    try { return await callApi(request, "upload_status", { versionId }, dispatch); }
    catch (error) {
      const gone = error instanceof ApplicationResponseError && error.data.code === "upload_not_found";
      // An earlier try stopped, and its upload has expired. Every repeat finds the next one under the same key.
      if (!startKey || !gone || tries === 5) throw error;
      return open(sha256(`${startKey}:${versionId}`), tries + 1);
    }
  };
  const upload = await open(key ? sha256(`${key}:inline-fallback-start`) : undefined), versionId = upload.versionId as string;
  if (upload.status !== "uploading") return upload;

  // Two paths can name one file, and the last one counts. A receipt is stale once its file is sent again.
  const receipts = new Map((upload.files as { relpath: string; bytes: number; sha256?: string }[]).map(receipt => [receipt.relpath, receipt]));
  for (const file of files) {
    const raw = bytesOf(file), name = options?.source === "archive" ? "original" : safeRelativePath(file.path, options ? "package" : "website");
    const receipt = receipts.get(name);
    if (receipt?.bytes === raw.length && receipt.sha256 === sha256(raw)) continue;
    receipts.delete(name);
    await callApi(request, "upload_file", { versionId, file: name, raw }, dispatch);
  }
  return callApi(request, "upload_commit", {
    versionId, body: { title, official, draft, capabilities, visibility }, query: { ...pinned, ...(options && { async: "1" }) },
  }, dispatch);
}

type Change = "content" | "capabilities" | "metadata" | "visibility";

/** What the input changes. Everything that adds a version names the version it replaces. */
function changeOf(input: PublicationInput): Change {
  const { slug, expected_version, title, official, draft, capabilities } = input;
  if (slug && draft !== undefined) throw new BadRequestError("Set Draft through the lifecycle endpoint when updating an artifact");
  if (draft && official) throw new BadRequestError("Draft and Official cannot be set together");
  const sources = [input.html, input.files, input.upload_id].filter(source => source !== undefined).length;
  if (sources > 1 || (!sources && !slug)) throw new BadRequestError("Provide exactly one of html, files or upload_id");
  const effects = EFFECTS.filter(name => input[name] !== undefined);
  if (!sources && capabilities !== undefined) {
    if (expected_version && title === undefined && official === undefined && !effects.length) return "capabilities";
    throw new BadRequestError("Capabilities-only updates require slug and expected_version and omit metadata and upload fields");
  }
  if (!sources) {
    if (expected_version !== undefined || official !== undefined || (title === undefined && !effects.length)) {
      throw new BadRequestError("Title-only update requires title and omits expected_version and official");
    }
    return title === undefined && effects.join() === "visibility" ? "visibility" : "metadata";
  }
  if (slug && !expected_version) throw new BadRequestError("expected_version is required for content replacement");
  if (!slug && expected_version !== undefined) throw new BadRequestError("expected_version is only used with an existing artifact");
  return "content";
}

function publicationFingerprint(request: Request, input: PublicationInput, advancedShare?: string): string {
  const query = new URL(request.url).searchParams;
  const share = request.headers.get("x-artifact-share") ?? query.get("share") ?? query.get("t");
  // Stored with each operation: another order here would refuse retries that span an upgrade.
  const digest = sha256(JSON.stringify(["publication-v1", publicationInput.parse(input), request.headers.get("x-artifact-tenant"), share]));
  return advancedShare ? sha256(JSON.stringify([digest, advancedShare])) : digest;
}

/** Answers a repeated request from what the first one saved, and applies the effects that are still missing. */
async function replay(
  request: Request, saved: Result, legacy: boolean, effects: PublicationEffects, dispatch: DispatchOptions | undefined, journal: EffectJournal, owner: string,
): Promise<Result> {
  let job = typeof saved.versionId === "string" ? await packageJobStatus(saved.versionId, owner) : null;
  if (job?.status === "failed" && job.retryable) job = await retryPackageJob(job.versionId, owner) ?? job;
  if (job && job.status !== "completed") return { ...job };
  if (!legacy) {
    const result = await applyPublicationEffects(request, saved, effects, dispatch, journal);
    if (job) await updateRecoveredPackageResult(job, owner, result);
    return result;
  }
  const { implicitPreview } = effects;
  const result = await applyPublicationEffects(request, saved, implicitPreview ? { preview: "auto", implicitPreview } : {}, dispatch, journal);
  const unknown = EFFECTS.filter(name => effects[name] !== undefined && !(name === "preview" && implicitPreview));
  return { ...result, ...Object.fromEntries(unknown.map(name => [`${name}Error`,
    "The content was saved; this older operation did not record the metadata outcome. Inspect the current setting before changing it."])) };
}

export async function publishArtifact(
  source: Request,
  input: PublicationInput,
  { dispatch, legacyFingerprint, advancedShare }: { dispatch?: DispatchOptions; legacyFingerprint?: string; advancedShare?: string } = {},
): Promise<{ result: Result; replayed: boolean }> {
  const change = changeOf(input);
  const { slug, expected_version, upload_id, title, official, draft, capabilities, visibility, tags, description, preview } = input;
  const effects: PublicationEffects = { visibility, tags, description, preview };
  if (change === "visibility") return { result: { slug, ...await writeVisibility(source, slug!, visibility!, dispatch) }, replayed: false };
  if (change === "metadata") {
    const named = title === undefined ? { slug } : await callApi(source, "rename", { slug, body: { title } }, dispatch);
    return { result: await applyPublicationEffects(source, named, effects, dispatch), replayed: false };
  }
  if (!slug && preview === undefined && !hasAgentPreview(input.files?.map(({ path }) => path) ?? [])) {
    Object.assign(effects, { preview: "auto", implicitPreview: true });
  }

  const key = source.headers.get("idempotency-key");
  let request = source, legacy = false;
  let journal: EffectJournal | undefined;
  if (key !== null) {
    assertOperationKey(key);
    const headers = new Headers(source.headers);
    headers.set("x-artifact-operation-input", publicationFingerprint(source, input, advancedShare));
    request = copyRequestContext(source, new Request(source.url, { method: "POST", headers, signal: source.signal }));
    const owner = await operationOwner(request);
    journal = { operation: operationId(owner, key) };
    const recovered = await recoverPublicationOperation(request, legacyFingerprint);
    if (recovered?.result) {
      return { result: await replay(request, recovered.result, recovered.legacy, effects, dispatch, journal, owner), replayed: true };
    }
    // An older release started this operation, so its key only matches the request without our fingerprint.
    legacy = recovered?.legacy ?? false;
    if (legacy) request = source;
  }
  const commitVisibility = legacy ? visibility : undefined;
  const saved = await publicationPlan.run(effects, () => {
    if (change === "capabilities") {
      return callApi(request, "edit", { slug, query: { expected_version: expected_version! }, body: { capabilities, method: "api" } }, dispatch);
    }
    if (upload_id === undefined) return publishContent(request, input, dispatch, commitVisibility);
    return commitUpload(request, upload_id, {
      targetSlug: slug ?? null, title, expectedVersion: expected_version, official, draft, capabilities, visibility: commitVisibility,
    }, dispatch);
  });
  if (saved.status === "completed" && saved.result) return { result: saved.result, replayed: true };
  return { result: await applyPublicationEffects(request, saved, effects, dispatch, journal), replayed: false };
}

/** JSON, or a form whose file comes as it is: base64 makes one a third larger, and a request has a limit. Both name the same operation. */
async function readInput(request: Request): Promise<PublicationInput> {
  const body = await readBodyWithinUploadLimit(request);
  if (!body.headers.get("content-type")?.toLowerCase().startsWith("multipart/form-data")) return publicationInput.parse(await body.json());
  const form = await body.formData(), text = form.get("publication"), sent = form.getAll("file"), [file] = sent;
  if (typeof text !== "string" || sent.length !== 1 || !(file instanceof File)) throw new BadRequestError("A form has the JSON in the field `publication` and one file in the field `file`");
  const input = publicationInput.parse(JSON.parse(text));
  if (input.files) throw new BadRequestError("Provide exactly one of html, files or upload_id");
  return { ...input, files: [{ path: file.name, encoding: "base64", content: Buffer.from(await file.arrayBuffer()).toString("base64") }] };
}

export async function POST(request: Request): Promise<Response> {
  const cookies: string[] = [];
  const observe = (response: Response) => { cookies.push(...response.headers.getSetCookie()); };
  try {
    const session = await resolveSession(request);
    await assertPresentedBearerAlive(request, session);
    if (!session && !isAdmin(request)) throw new AuthError("Sign in or use a publishing credential");
    const input = await readInput(request);
    const target = input.slug ? await getSiteBySlug(input.slug) : null;
    await assertMutationOrigin(request, target ?? undefined);
    const { result } = await publishArtifact(request, input, { dispatch: { http: true, observe } });
    if (result.status === "failed") {
      const failure = result.failure as { status: number; body: unknown } | undefined;
      return privateJson(failure?.body ?? { error: result.error ?? "Package processing failed" }, failure?.status ?? 409);
    }
    const response = privateJson(result, pendingPublication(result) ? 202 : 200);
    for (const cookie of cookies) response.headers.append("set-cookie", cookie);
    return response;
  } catch (error) {
    if (error instanceof ApplicationResponseError) return withRetryAfter(privateJson(error.data, error.statusCode), error);
    const response = operationErrorResponse(error);
    if (error instanceof OperationError) response.headers.set("cache-control", "private, no-store");
    return response;
  }
}
