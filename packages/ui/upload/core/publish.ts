import type { Translator } from "@reslope/contracts/i18n";
import { DEFAULT_ARCHIVE_MAX_BYTES } from "@reslope/contracts/package-contract";
import type { PackageJobStatus } from "@reslope/contracts/package-job";
import { fitsOneRequest, isSafePath, packageFor, sizeOf, type Picked } from "./files";
import { quotaDetails, UploadProblem } from "./problem";

export interface Answer { status: number; data: Record<string, unknown> }
/**
 * Has a `body`, or the parts of a multipart `form`. The app builds the form, because React Native takes a file in another way than a browser.
 * It keeps the order of the parts: the server knows a repeated publication by it.
 */
type Message = { method?: string; headers?: Record<string, string>; body?: Blob | string; form?: Record<string, string | File> };
export interface UploadBrowser {
  /** A transport that encodes the file can leave room for that encoding. */
  inlineLimit?: number;
  /** Status 0 means that no answer arrived. The server may have acted on the request all the same. */
  send(path: string, message?: Message): Promise<Answer>;
  now(): number;
  wait(ms: number): Promise<void>;
  /** SHA-256 in hex, or null where the browser offers none, as on plain HTTP. */
  digest(data: Blob): Promise<string | null>;
  /** The person signed in, null for nobody, undefined while that is not known. Then nothing is saved. */
  account(): string | null | undefined;
  /** Outlives the app. Holds only uploads whose outcome is not known. */
  saved: { get(key: string): string | null; set(key: string, value: string): void; delete(key: string): void };
  newKey(): string;
}

export interface Upload {
  content: Picked;
  title?: string;
  official?: boolean;
  draft?: boolean;
  /** The workspace and audience the person agreed to for a new artifact. The server refuses to publish it for others. */
  access?: string;
  /** Nobody else can open the new artifact until the person chooses otherwise. Only for a server with the feature `start-private`: another one ignores it. Excludes `access`. */
  start?: "private";
  /** What the pages may use. Without it a new version keeps what the one before it had. In another order it counts as another upload. */
  capabilities?: object;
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
export interface Published { slug: string; versionId: string }
/** A new page made from a package is published in the background, so only its job is known. */
export type UploadResult = Published | { job: string } | null;

interface Attempt {
  key?: string; session?: string; sent: Set<string>;
  /** Tells its content and choices from others. */
  content?: string | null;
  /** What it is saved under, and until when. */
  name?: string | null; until?: number;
  /** How it was found in what an earlier run of the app saved. */
  found?: "content" | "size";
}

const CHUNK = 4 * 1024 * 1024;
/** The server forgets the outcome of an upload six hours after it was opened. */
const REMEMBERED = 5 * 60 * 60 * 1000;
const POLL = 2000;
const isOk = ({ status }: Answer) => status >= 200 && status < 300;
const isPassing = ({ status }: Answer) => [0, 408, 409, 425, 429].includes(status) || status >= 500;
const jobIn = ({ data }: Answer) =>
  ["queued", "processing", "failed", "completed"].includes(String(data.status)) ? data as unknown as PackageJobStatus : undefined;
const archiveIn = (content: Picked) => packageFor(content)?.source === "archive" ? content.files[0].file : null;
const json = (body: object) => ({ headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/**
 * Publishes new pages and new versions.
 *
 * Every publication carries a key, and the server publishes one key once. When the outcome is unknown, the attempt
 * is kept: the same upload, chosen again, continues it and gets the earlier result if there was one. A new page is also
 * saved, for an app that was closed in between. Without a digest only an archive is, because the server can compare it.
 */
export function createUploads({ send, now, wait, digest, account, saved, newKey, inlineLimit }: UploadBrowser, t: Translator) {
  let unfinished: { signature: string; attempt: Attempt } | null = null;
  const unconfirmed = t("It is not clear whether the upload arrived. Try again to check.");
  const interrupted = t("The upload stopped. Choose the same file again to go on.");

  function failure({ status, data }: Answer, fallback: string, noAnswer = unconfirmed) {
    const quota = quotaDetails(data);
    const kind = quota ? "quota" : data.code === "access_changed" ? "access" : status === 409 && (data.code === "version_conflict" || data.currentVersionId) ? "conflict"
      : status === 0 || isPassing({ status, data }) && data.code !== "idempotency_conflict" ? "unknown" : "refused";
    const message = data.error === "internal error"
      ? t("The server could not process this upload. Try again. If it still fails, ask the administrator to look at the upload logs.")
      : status === 404 && /^site not found$/i.test(String(data.error)) ? t("This artifact is no longer available.")
        : typeof data.error === "string" && data.error || fallback;
    return new UploadProblem(kind, status === 0 ? noAnswer : message, quota);
  }
  function accept(answer: Answer, fallback: string, noAnswer?: string) {
    if (!isOk(answer)) throw failure(answer, fallback, noAnswer);
    return answer.data;
  }
  /** A question about an earlier attempt. Whatever goes wrong here says nothing about that attempt. */
  async function ask(path: string, fallback: string, message?: Message, ours = true) {
    const answer = await send(path, message);
    if (isOk(answer) || answer.status === 404 || !ours && !isPassing(answer)) return answer;
    throw new UploadProblem("unknown", failure(answer, fallback).message);
  }
  const statusOf = (session: string) => ask(`/api/v1/uploads/${session}`, t("Could not start the upload"));
  const open = (body: object) => send("/api/v1/uploads", { method: "POST", ...json(body) });

  async function publishOnce(path: string, attempt: Attempt, message: Message) {
    const key = attempt.key ??= newKey();
    remember(attempt);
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
        throw new UploadProblem("unknown", failure(answer, t("Could not check the upload")).message);
      } else if (++misses >= 5) {
        throw new UploadProblem("unknown", t("Could not check the upload. Try again."));
      }
      await wait(POLL);
    }
  }

  async function sendWhole({ content, title, official, draft, capabilities, access, start, version }: Upload, attempt: Attempt) {
    // Another order here would refuse a retry that spans an update of the app.
    const form = { mode: "file", file: content.files[0].file, official: String(Boolean(official)), ...(draft && { draft: "true" }), ...(title && { title }), ...(capabilities && { capabilities: JSON.stringify(capabilities) }) };
    const query = String(new URLSearchParams({ ...(version && { expected_version: version.expected }), ...(access && { expected_access: access }), ...(start && { start }) }));
    const path = `/api/v1/artifacts${version ? `/${encodeURIComponent(version.slug)}/versions` : ""}${query && `?${query}`}`;
    const answer = await publishOnce(path, attempt, { form });
    return accept(answer, version ? t("Could not confirm the new version. Try again to check.") : t("Publish failed ({status})", { status: answer.status }));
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

  async function checkSize(archive: File) {
    const { uploadLimits } = accept(await send("/api/v1/auth/me"), t("Could not start the upload")) as { uploadLimits?: { archiveMaxBytes?: number } };
    if (archive.size > (uploadLimits?.archiveMaxBytes || DEFAULT_ARCHIVE_MAX_BYTES)) throw new UploadProblem("refused", t("This archive is larger than the server accepts."));
  }

  function remember({ name, key = "", session = "", ...attempt }: Attempt) {
    if (name) saved.set(name, [attempt.until, key, session].join(" "));
  }
  function forget({ name }: Attempt) { if (name) saved.delete(name); }
  /** Finds what an earlier run of the app left of this upload. */
  async function recall({ content, title, official, draft, capabilities, access, start }: Upload, archive: File | null): Promise<Attempt> {
    const person = account(), choices = [title ?? "", Boolean(official), ...(archive ? [archive.name] : []), ...(draft ? ["draft"] : []), ...(capabilities ? [capabilities] : []), ...(access ? [access] : []), ...(start ? [{ start }] : [])], files = [];
    for (const { path, file } of content.files) {
      const hashes = [];
      for (let offset = 0; offset < file.size; offset += CHUNK) hashes.push(await digest(file.slice(offset, offset + CHUNK)));
      files.push([path, file.size, hashes]);
    }
    const exact = await digest(new Blob([JSON.stringify([choices, content.folder, files])]));
    const known = exact ?? (archive && `server-verified:${archive.size}:${JSON.stringify(choices)}`);
    const name = person !== undefined && known ? `${person ?? "anonymous"}:${known}` : null;
    const [until, key, session] = name && saved.get(name)?.split(" ") || [];
    return Number(until) > now() ? { content: known, name, until: Number(until), key: key || undefined, session: session || undefined, found: exact ? "content" : "size", sent: new Set() }
      : { content: known, name, until: now() + REMEMBERED, sent: new Set() };
  }

  async function sendParts(upload: Upload, attempt: Attempt, events: UploadEvents): Promise<UploadResult> {
    const { content, title, official, draft, capabilities, access, start, version } = upload, options = packageFor(content), total = sizeOf(content);
    const archive = archiveIn(content);
    const progress = (done: number) => events.progress?.(done, total);
    const startOver = () => {
      forget(attempt);
      Object.assign(attempt, { key: undefined, session: undefined, found: undefined, until: now() + REMEMBERED });
      attempt.sent.clear();
    };
    const finish = (session: string) => version ? processed(session, upload, events) : { job: session };
    progress(0);

    if (attempt.session) {
      const answer = await statusOf(attempt.session), job = jobIn(answer);
      if (job) {
        const mine = attempt.found !== "size" || await events.confirmPrevious?.();
        if (mine == null) return null;
        if (mine) {
          if (version && job.status === "failed" && job.retryable) await ask(`/api/v1/uploads/${attempt.session}/retry`, t("Could not confirm the new version. Try again to check."), { method: "POST" });
          return finish(attempt.session);
        }
        startOver();
      } else {
        if (attempt.key) {
          const { data } = await ask(`/api/v1/operations/${encodeURIComponent(attempt.key)}`, unconfirmed, undefined, !attempt.found);
          if (data.status === "completed") return published((data.result ?? {}) as Record<string, unknown>, upload);
          if (data.status === "running") throw new UploadProblem("unknown", t("The server is still working on this upload. Try again in a moment."));
        }
        if (answer.status === 404) startOver();
      }
    }

    for (;;) {
      if (!attempt.session) {
        const opened = accept(await open({ slug: version?.slug, title: title || options?.name, package: options }), t("Could not start the upload"));
        attempt.session = String(opened.versionId);
        remember(attempt);
      }
      if (archive ? await sendArchive(attempt.session, archive, progress) : await sendFiles(content, attempt, progress)) break;
      startOver();
    }

    const query = new URLSearchParams({ ...(version && { expected_version: version.expected }), ...(access && { expected_access: access }), ...(start && { start }), ...(options && { async: "1" }) });
    const answer = await publishOnce(`/api/v1/uploads/${attempt.session}/commit?${query}`, attempt, json({ official: Boolean(official), draft: draft || undefined, capabilities }));
    const data = accept(answer, version ? t("Could not confirm the new version. Try again to check.") : t("Could not finish the upload"));
    if (!jobIn(answer)) return published(data, upload);
    return finish(attempt.session);
  }

  return {
    async publish(upload: Upload, events: UploadEvents = {}): Promise<UploadResult> {
      const { content } = upload;
      const whole = !packageFor(content) && !content.folder && fitsOneRequest(content.files[0], inlineLimit);
      if (!content.files.every(({ path }) => isSafePath(path))) {
        throw new UploadProblem("refused", t("Upload paths must be relative and cannot contain parent-directory segments."));
      }
      const archive = archiveIn(content);
      if (archive) await checkSize(archive);
      const before: Attempt = upload.version ? { sent: new Set() } : await recall(upload, archive);
      const signature = JSON.stringify({ ...upload, known: before.content, content: [content.folder, content.files.map(({ path, file }) => [path, file.size, file.lastModified])] });
      if (unfinished?.signature !== signature) unfinished = { signature, attempt: before };
      const { attempt } = unfinished;
      try {
        const result = whole ? published(await sendWhole(upload, attempt), upload) : await sendParts(upload, attempt, events);
        unfinished = null;
        if (result) forget(attempt);
        return result;
      } catch (problem) {
        if (problem instanceof UploadProblem && problem.kind !== "unknown") {
          unfinished = null;
          // The server still has the parts of a refused archive, so another try need not send them again. One in another workspace is of no use.
          if (archive && attempt.session && problem.kind !== "access") remember({ ...attempt, key: undefined });
          else forget(attempt);
          // The person is asked again, and the next try is a new upload. The refused one would stay in their list as failed.
          if (upload.version && attempt.session && ["access", "conflict"].includes(problem.kind)) void send(`/api/v1/uploads/${attempt.session}`, { method: "DELETE" });
        }
        throw problem;
      }
    },
  };
}
