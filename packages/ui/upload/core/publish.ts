import type { Translator } from "@reslope/contracts/i18n";
import { DEFAULT_ARCHIVE_MAX_BYTES } from "@reslope/contracts/package-contract";
import type { PackageJobStatus } from "@reslope/contracts/package-job";
import { fitsOneRequest, isSafePath, packageFor, sizeOf, type Picked } from "./files";
import { quotaDetails, UploadProblem } from "./problem";

export interface Answer { status: number; data: Record<string, unknown> }
type Message = { method?: string; headers?: Record<string, string>; body?: Blob | FormData | string };
export interface UploadBrowser {
  /** Status 0 means that no answer arrived. The server may have acted on the request all the same. */
  send(path: string, message?: Message): Promise<Answer>;
  wait(ms: number): Promise<void>;
  /** SHA-256 in hex, or null where the browser offers none, as on plain HTTP. */
  digest(data: Blob): Promise<string | null>;
  /** Remembers interrupted archives across reloads. */
  saved: { get(key: string): string | null; set(key: string, value: string): void; delete(key: string): void };
  newKey(): string;
}

export interface Upload {
  /** The HTML a bookmarklet brought, or the files a person chose. */
  content: string | Picked;
  title?: string;
  official?: boolean;
  draft?: boolean;
  /** Publishes a version of this artifact, provided the expected one is still current. */
  version?: { slug: string; expected: string };
}
export interface UploadEvents {
  progress?(done: number, total: number): void;
  /** The files are safe on the server, which now unpacks them. */
  processing?(job: PackageJobStatus): void;
  /** An archive of the same name and size was sent before and cannot be compared. True shows that upload, false sends this one, null stops. */
  confirmPrevious?(): Promise<boolean | null>;
}
export interface Published { slug: string; versionId: string; editToken?: string }
/** A new page made from a package is published in the background, so only its job is known. */
export type UploadResult = Published | { job: string } | null;

interface Attempt { key?: string; session?: string; sent: Set<string>; committed?: boolean }
type Parts = Upload & { content: Picked };

const CHUNK = 4 * 1024 * 1024;
const POLL = 2000;
const isOk = ({ status }: Answer) => status >= 200 && status < 300;
const isPassing = ({ status }: Answer) => [0, 408, 409, 425, 429].includes(status) || status >= 500;
const jobIn = ({ data }: Answer) =>
  ["queued", "processing", "failed", "completed"].includes(String(data.status)) ? data as unknown as PackageJobStatus : undefined;
const json = (body: object) => ({ headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/**
 * Publishes new pages and new versions.
 *
 * Every publication carries a key, and the server publishes one key once. When the outcome is unknown, the attempt
 * is kept: the same upload, chosen again, continues it and gets the earlier result if there was one.
 */
export function createUploads({ send, wait, digest, saved, newKey }: UploadBrowser, t: Translator) {
  let unfinished: { signature: string; attempt: Attempt } | null = null;
  const unconfirmed = t("Could not confirm the uploaded version. Retry to check the result.");
  const interrupted = t("Upload interrupted. Select the same file again to resume.");

  function failure({ status, data }: Answer, fallback: string, noAnswer = unconfirmed) {
    const quota = quotaDetails(data);
    const kind = quota ? "quota" : status === 409 && (data.code === "version_conflict" || data.currentVersionId) ? "conflict"
      : status === 0 || isPassing({ status, data }) && data.code !== "idempotency_conflict" ? "unknown" : "refused";
    const message = data.error === "internal error"
      ? t("The server could not process this upload. Try again. If it still fails, ask the administrator to check the upload logs.")
      : typeof data.error === "string" && data.error || fallback;
    return new UploadProblem(kind, status === 0 ? noAnswer : message, quota);
  }
  function accept(answer: Answer, fallback: string, noAnswer?: string) {
    if (!isOk(answer)) throw failure(answer, fallback, noAnswer);
    return answer.data;
  }
  /** A question about an earlier attempt. Whatever goes wrong here says nothing about that attempt. */
  async function ask(path: string, fallback: string, message?: Message) {
    const answer = await send(path, message);
    if (isOk(answer) || answer.status === 404) return answer;
    throw new UploadProblem("unknown", failure(answer, fallback).message);
  }
  const statusOf = (session: string) => ask(`/api/v1/uploads/${session}`, t("Could not start the upload"));
  const open = (body: object) => send("/api/v1/uploads", { method: "POST", ...json(body) });

  async function publishOnce(path: string, attempt: Attempt, message: Message) {
    const key = attempt.key ??= newKey();
    const post = () => send(path, { ...message, method: "POST", headers: { ...message.headers, "idempotency-key": key } });
    const answer = await post();
    if (answer.data.code !== "identity_required") return answer;
    // The server ties keys to an identity. A first-time guest gets one by opening an upload.
    const opened = await open({});
    return isOk(opened) ? post() : opened;
  }
  /** Repeating a file is safe, so a passing failure is retried here. */
  async function put(path: string, body: Blob, comparing = false) {
    for (let delay = 1000; ; delay *= 2) {
      const answer = await send(path, { method: "PUT", body });
      if (isOk(answer) || !isPassing(answer) || comparing && answer.status === 409) return answer;
      if (delay > 4000) return answer.status === 409 ? answer : { status: 0, data: {} };
      await wait(delay);
    }
  }

  function published(data: Record<string, unknown>, { version }: Upload) {
    if (typeof data[version ? "versionId" : "slug"] === "string") return data as unknown as Published;
    throw new UploadProblem("unknown", unconfirmed);
  }

  async function processed(session: string, upload: Upload, { processing }: UploadEvents) {
    for (let misses = 0; ;) {
      const answer = await send(`/api/v1/uploads/${session}`), job = jobIn(answer);
      if (job) {
        misses = 0;
        processing?.(job);
        if (job.status === "completed" && job.result) return published(job.result, upload);
        if (job.status === "failed") {
          const { status, body } = job.failure ?? { status: job.retryable ? 500 : 422, body: { error: job.error } };
          throw failure({ status, data: body }, t("Package processing failed"));
        }
      } else if (isOk(answer) || !isPassing(answer)) {
        throw new UploadProblem("unknown", failure(answer, t("Could not check package processing")).message);
      } else if (++misses >= 5) {
        throw new UploadProblem("unknown", t("Could not check package processing. Resume upload {id} from your Account page.", { id: session }));
      }
      await wait(POLL);
    }
  }

  async function sendWhole({ content, title, official, draft, version }: Upload, attempt: Attempt) {
    const form = new FormData();
    if (typeof content === "string") { form.set("mode", "paste"); form.set("html", content); }
    else { form.set("mode", "file"); form.set("file", content.files[0].file, content.files[0].file.name); }
    form.set("official", String(Boolean(official)));
    if (draft) form.set("draft", "true");
    if (title) form.set("title", title);
    const path = version ? `/api/v1/artifacts/${encodeURIComponent(version.slug)}/versions?${new URLSearchParams({ expected_version: version.expected })}` : "/api/v1/artifacts";
    const answer = await publishOnce(path, attempt, { body: form });
    return accept(answer, version ? t("Uploading the new version failed") : t("Publish failed ({status})", { status: answer.status }));
  }

  /** Sends what the server does not have yet. False means that it holds a different archive. */
  async function sendArchive(session: string, file: File, progress: (bytes: number) => void) {
    const { data } = await statusOf(session);
    const held = (data.partialFiles as { path: string; sealed?: boolean; chunks: { bytes: number; sha256?: string }[] }[] | undefined)
      ?.find(({ path }) => path === "original");
    let offset = 0, index = 0;
    const sendChunk = async (part: Blob, final: boolean, comparing = false) => {
      const answer = await put(`/api/v1/uploads/${session}/chunks?index=${index}&final=${final ? 1 : 0}`, part, comparing);
      if (comparing && answer.status === 409) return false;
      accept(answer, interrupted, interrupted);
      return true;
    };
    for (const chunk of held?.chunks ?? []) {
      const part = file.slice(offset, offset + chunk.bytes), hash = await digest(part);
      if (part.size !== chunk.bytes || hash && hash !== chunk.sha256) return false;
      // Without a digest the server compares the bytes itself, and answers 409 when they differ.
      if (!hash && !await sendChunk(part, Boolean(held?.sealed) && index === held!.chunks.length - 1, true)) return false;
      offset += chunk.bytes; index++;
    }
    progress(offset);
    if (held?.sealed) return offset === file.size;
    do {
      const end = Math.min(offset + CHUNK, file.size);
      await sendChunk(file.slice(offset, end), end === file.size);
      offset = end; index++;
      progress(offset);
    } while (offset < file.size);
    return true;
  }

  async function sendFiles({ files }: Picked, { session, sent }: Attempt, progress: (bytes: number) => void) {
    let done = 0;
    for (const { path, file } of files) {
      if (!sent.has(path)) {
        accept(await put(`/api/v1/uploads/${session}/files/${path.split("/").map(encodeURIComponent).join("/")}`, file), t("{path} failed to upload", { path }), interrupted);
        sent.add(path);
      }
      progress(done += file.size);
    }
    return true;
  }

  /** Checks the size of an archive, then names it so that a new page can be resumed after a reload. */
  async function archiveMemory({ title, official, draft, version }: Upload, file: File) {
    const { user, uploadLimits } = accept(await send("/api/v1/auth/me"), t("Could not start the upload")) as { user?: { id: string }; uploadLimits?: { archiveMaxBytes?: number } };
    if (file.size > (uploadLimits?.archiveMaxBytes || DEFAULT_ARCHIVE_MAX_BYTES)) throw new UploadProblem("refused", t("Archive exceeds the server upload limit."));
    if (version) return null;
    const hashes = [];
    for (let offset = 0; offset < file.size; offset += CHUNK) hashes.push(await digest(file.slice(offset, offset + CHUNK)));
    const whole = await digest(new Blob([JSON.stringify([file.size, hashes])]));
    return { exact: whole !== null, key: `${user?.id || "anonymous"}:${whole ?? `server-verified:${file.size}`}:${JSON.stringify([title ?? "", Boolean(official), file.name, ...(draft ? ["draft"] : [])])}` };
  }

  async function sendParts(upload: Parts, attempt: Attempt, events: UploadEvents): Promise<UploadResult> {
    const { content, title, official, draft, version } = upload, options = packageFor(content), total = sizeOf(content);
    const archive = options?.source === "archive" ? content.files[0].file : null;
    const remembered = archive && await archiveMemory(upload, archive);
    const progress = (done: number) => events.progress?.(done, total);
    const startOver = () => { Object.assign(attempt, { key: undefined, session: undefined, committed: false }); attempt.sent.clear(); };
    const finish = (session: string) => version ? processed(session, upload, events) : { job: session };
    progress(0);

    const known = Boolean(attempt.session);
    attempt.session ??= remembered && saved.get(remembered.key) || undefined;
    if (attempt.session) {
      const answer = await statusOf(attempt.session), job = jobIn(answer);
      if (job) {
        const mine = known || remembered?.exact || await events.confirmPrevious?.();
        if (mine == null) return null;
        if (remembered) saved.delete(remembered.key);
        if (mine) {
          if (version && job.status === "failed" && job.retryable) await ask(`/api/v1/uploads/${attempt.session}/retry`, t("Uploading the new version failed"), { method: "POST" });
          return finish(attempt.session);
        }
        startOver();
      } else {
        if (attempt.committed) {
          const { data } = await ask(`/api/v1/operations/${encodeURIComponent(attempt.key!)}`, unconfirmed);
          if (data.status === "completed") return published((data.result ?? {}) as Record<string, unknown>, upload);
          if (data.status === "running") throw new UploadProblem("unknown", t("The upload is still being processed. Retry shortly to check its result."));
        }
        if (answer.status === 404) startOver();
      }
    }

    for (;;) {
      if (!attempt.session) {
        const opened = accept(await open({ slug: version?.slug, title: title || content.folder?.name || options?.name, package: options }), t("Could not start the upload"));
        attempt.session = String(opened.versionId);
        if (remembered) saved.set(remembered.key, attempt.session);
      }
      if (archive ? await sendArchive(attempt.session, archive, progress) : await sendFiles(content, attempt, progress)) break;
      startOver();
    }

    const query = new URLSearchParams({ ...(version && { expected_version: version.expected }), ...(options && { async: "1" }) });
    attempt.committed = true;
    const answer = await publishOnce(`/api/v1/uploads/${attempt.session}/commit?${query}`, attempt, json({ official: Boolean(official), draft: draft || undefined }));
    const data = accept(answer, version ? t("Uploading the new version failed") : t("Failed to commit the upload"));
    if (!jobIn(answer)) return published(data, upload);
    if (remembered) saved.delete(remembered.key);
    return finish(attempt.session);
  }

  return {
    async publish(upload: Upload, events: UploadEvents = {}): Promise<UploadResult> {
      const { content } = upload;
      const whole = typeof content === "string" || !packageFor(content) && fitsOneRequest(content.files[0]);
      if (typeof content !== "string" && !content.files.every(({ path }) => isSafePath(path))) {
        throw new UploadProblem("refused", t("Upload paths must be relative and cannot contain parent-directory segments."));
      }
      const signature = JSON.stringify({ ...upload, content: typeof content === "string" ? content
        : [content.folder, content.files.map(({ path, file }) => [path, file.size, file.lastModified])] });
      if (unfinished?.signature !== signature) unfinished = { signature, attempt: { sent: new Set() } };
      const { attempt } = unfinished;
      try {
        const result = whole ? published(await sendWhole(upload, attempt), upload) : await sendParts(upload as Parts, attempt, events);
        unfinished = null;
        return result;
      } catch (problem) {
        if (problem instanceof UploadProblem && problem.kind !== "unknown") unfinished = null;
        throw problem;
      }
    },
  };
}
