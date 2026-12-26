import { randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { translatorFor } from "@reslope/contracts/i18n";
import { DEFAULT_INLINE_BODY_MAX_BYTES } from "@reslope/contracts/upload-contract";
import { UploadProblem } from "@reslope/ui/upload/core/problem";
import { createUploads, type Published, type Upload, type UploadBrowser } from "@reslope/ui/upload/core/publish";
import { digest, read, type Artifact, type Ask } from "./content";

export interface Creation {
  key: string;
  metadata: { title: string; description?: string; tags: string[] };
  saved?: { name: string; value: string };
}
interface Job {
  status: string; result?: Published; error?: string;
  failure?: { body: { error?: string; code?: string } };
}
const wait = (ms: number, signal?: AbortSignal) => pause(ms, undefined, { signal });

/** A commit can still be processing when the app next starts. */
export async function jobResult(ask: Ask, id: string, signal?: AbortSignal) {
  for (;;) {
    const job = await read<Job>(ask, "/api/v1/uploads/" + encodeURIComponent(id));
    if (job.status === "uploading") return;
    if (job.status === "completed" && job.result) return job.result;
    if (job.status === "failed") {
      const body = job.failure?.body;
      throw new UploadProblem(body?.code === "version_conflict" ? "conflict" : "refused", body?.error || job.error || "Upload failed");
    }
    if (job.status !== "queued" && job.status !== "processing") throw new UploadProblem("unknown", "Missing upload status");
    await wait(2000, signal);
  }
}

/** Only the first commit goes through publications. It makes the copy private even on a public-by-default server. */
export async function publish(ask: Ask, accountId: string, upload: Upload, first: Creation | undefined,
  checkpoint: (job?: string) => Promise<void>, signal?: AbortSignal) {
  const t = translatorFor("en");
  const publication = (source: object) => JSON.stringify({ ...source, ...first?.metadata, visibility: "private", capabilities: upload.capabilities });
  const inline = (name: string, content: string) => publication({ files: [{ path: name, encoding: "base64", content }] });
  const single = first && upload.content.files[0];
  // Each four available base64 characters hold three bytes. Count the actual metadata in UTF-8.
  const inlineLimit = single ? 3 * Math.floor((DEFAULT_INLINE_BODY_MAX_BYTES - Buffer.byteLength(inline(single.file.name, ""))) / 4) : undefined;
  let dirty = false;
  const saved: UploadBrowser["saved"] = {
    get: name => first?.saved?.name === name ? first.saved.value : null,
    set(name, value) { if (first) { first.saved = { name, value }; dirty = true; } },
    // Keep the key until the same file also holds the pair, including while a package is processing.
    delete() {},
  };
  const send: UploadBrowser["send"] = async (path, { form, body, headers, method } = {}) => {
    const commit = headers?.["idempotency-key"];
    const session = /^\/api\/v1\/uploads\/([^/]+)\/commit/.exec(path)?.[1];
    let payload: BodyInit | undefined = body;
    if (first && commit) {
      const file = form?.file as File | undefined;
      if (file && inlineLimit !== undefined && file.size > inlineLimit) {
        const problem = new UploadProblem("refused", t("The Office file {name} is too large for the first Send. The maximum is {limit} bytes.", { name: file.name, limit: inlineLimit }));
        throw Object.assign(problem, { office: { name: file.name, size: file.size, limit: inlineLimit } });
      }
      path = "/api/v1/publications";
      headers = { ...headers, "content-type": "application/json" };
      payload = file ? inline(file.name, Buffer.from(await file.arrayBuffer()).toString("base64")) : publication({ upload_id: session });
    } else if (form) {
      payload = new FormData();
      for (const [name, value] of Object.entries(form)) payload.set(name, value);
    }
    if (dirty || commit) { await checkpoint(session); dirty = false; }
    const answer = await ask(path, { method, headers, body: payload });
    const data = await answer.json().catch(() => null) as Record<string, unknown> | null;
    if (answer.status === 507) throw new UploadProblem("refused", String(data?.error || "Insufficient space"));
    return { status: !data && answer.ok ? 0 : answer.status, data: data ?? {} };
  };
  const uploads = createUploads({ send, saved, digest, inlineLimit, account: () => accountId, now: Date.now,
    newKey: () => first?.key ?? randomUUID(), wait: ms => wait(ms, signal) }, t);
  const result = await uploads.publish(upload);
  const done = result && ("job" in result ? await jobResult(ask, result.job, signal) : result);
  if (!done?.slug || !done.versionId) throw new UploadProblem("unknown", "Missing publication result");
  return done as Published & { kind?: Artifact["kind"] };
}
