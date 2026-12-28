import { createArtifactClient } from "@reslope/client";
import type { PackageJobStatus } from "@reslope/contracts/package-job";
import type { SharingState } from "@reslope/contracts/sharing-policy";
import { RequestError } from "@reslope/connections/requests";
import { createUploads, type UploadBrowser, type UploadEvents } from "@reslope/ui/upload/core/publish";
import { quotaDetails, UploadProblem } from "@reslope/ui/upload/core/problem";
import { uuid } from "expo";
import { fetchFor } from "@/accounts";
import { readBytes } from "@/answer";
import { answer } from "@/artifacts";
import type { Audience, Folder, Library } from "@/data";
import { t } from "@/i18n";
import { digest, fileToSend, formBody, uploads } from "@/sending";
import type { Share } from "@/shares";

export interface Choices { title: string; folder?: Folder; audience: Audience }
/** What came of it. Only after a problem of the kind "unknown" the artifact may be there all the same: then the same file has to be sent again with the same choices. */
export type Outcome =
  | { kind: "published"; slug: string; /** The step that did not work. */ missing?: Missing }
  | { kind: "stopped"; problem: UploadProblem }
  | { kind: "too-old" }
  | { kind: "unreachable" };

const answerSize = 4 * 1024 * 1024;
const wait = (ms: number) => new Promise<void>(done => setTimeout(done, ms));

const sendFor = ({ id, baseUrl }: Library, signal?: AbortSignal): UploadBrowser["send"] => async (path, { form, ...message } = {}) => {
  let response;
  try {
    const whole = form && await formBody(form);
    response = await fetchFor(id)(baseUrl + path, { ...message, signal, ...(whole && { body: whole.body, headers: { ...message.headers, ...whole.headers } }) });
    const data = JSON.parse(new TextDecoder().decode(await readBytes(response, answerSize)));
    return { status: response.status, data: Object(data) };
  } catch (error) {
    // Nothing is tried again once the person has left.
    if (signal?.aborted) throw new UploadProblem("unknown", "");
    const reason = error instanceof RequestError && error.failure.reason;
    // Not a refusal: an earlier try may have arrived.
    if (reason === "signed-out") throw new UploadProblem("unknown", t("Your session has expired. Sign in again in your library."));
    // A proxy explains its refusal in a page of its own.
    return { status: reason === "busy" ? 429 : response && !response.ok ? response.status : 0, data: {} };
  }
};

/** Publishes a file for nobody but the person, and only then puts it into the folder and lets others in. The same call again goes on where an earlier one
    stopped, also after the app was closed, and never makes a second artifact. After the signal it stays private if it is there already. */
export async function publish(library: Library, { file, name, size }: Share, { title, folder, audience }: Choices, { progress, processing }: Pick<UploadEvents, "progress" | "processing"> = {}, signal?: AbortSignal): Promise<Outcome> {
  const { id, baseUrl } = library, client = createArtifactClient({ baseUrl, fetch: fetchFor(id) as typeof fetch }), send = sendFor(library, signal);
  // A server that does not know it would publish the file for whoever its default lets in.
  const server = await answer(signal ?? new AbortController().signal, async signal => {
    const instance = await client.instance(signal);
    return { ready: await client.hasFeature(instance, "start-private", signal) };
  });
  if (!server.ok) return { kind: "unreachable" };
  if (!server.ready) return { kind: "too-old" };

  let ended: string | undefined;
  const core = createUploads({
    send, digest, wait, now: Date.now, newKey: uuid.v4, account: () => id,
    saved: {
      get: key => uploads.get(id, key),
      // If the phone cannot keep it, nothing is sent: a repeat would be a second upload.
      set: (key, value) => uploads.set(id, key, value),
      // The core is done with an archive as soon as the server has it. A repeat has to find it until it is open.
      delete(key) { ended = key; },
    },
  }, t);
  let outcome: Outcome;
  try {
    const result = await core.publish({ content: { files: [{ path: name, file: fileToSend(file, { name, size }) }] }, title, start: "private" }, { progress, processing });
    const { slug } = result && "job" in result ? await unpacked(send, result.job, processing) : result ?? {};
    // It becomes part of an address.
    if (typeof slug !== "string" || !/^[\w-]{1,100}$/.test(slug)) throw new UploadProblem("unknown", t("It is not clear whether the upload arrived. Try again to check."));
    outcome = { kind: "published", slug, missing: await arrange(library, slug, { folder, audience }, signal) };
  } catch (error) {
    const problem = error instanceof UploadProblem ? error : new UploadProblem("unknown", t("Upload failed"));
    if (problem.kind === "unknown") return { kind: "stopped", problem };
    outcome = { kind: "stopped", problem };
  }
  try { if (ended) uploads.set(id, ended); } catch { /* It goes by itself. */ }
  return outcome;
}

/** Follows an archive that the server unpacks. */
async function unpacked(send: UploadBrowser["send"], job: string, processing: UploadEvents["processing"]): Promise<Record<string, unknown>> {
  for (let misses = 0; ; await wait(2000)) {
    const { status, data } = await send(`/api/v1/uploads/${encodeURIComponent(job)}`), said = data as Partial<PackageJobStatus>;
    if (said.status === "completed") return Object(said.result);
    if (said.status === "failed") {
      const { error } = said.failure?.body ?? said, quota = quotaDetails(Object(said.failure?.body));
      throw new UploadProblem(quota ? "quota" : "refused", typeof error === "string" && error || t("Package processing failed"), quota);
    }
    if (status === 200 && (said.status === "queued" || said.status === "processing")) {
      misses = 0;
      processing?.(said as PackageJobStatus);
    } else if (++misses >= 5) throw new UploadProblem("unknown", t("Could not check the upload. Try again."));
  }
}

/** With "folder" and "access" only its owner can open it, for the first time at least. With "unclear" nobody knows: the server has not refused. */
export type Missing = "folder" | "access" | "unclear";

/** Lets others in only once it is in its folder, and returns the step that failed. Both can be repeated. An access that somebody chose meanwhile stays. */
export async function arrange({ id, baseUrl }: Library, slug: string, { folder, audience }: Pick<Choices, "folder" | "audience">, stop = new AbortController().signal): Promise<Missing | undefined> {
  let refused = false;
  const ask = (path: string, body?: object) => answer(stop, async signal => {
    const response = await fetchFor(id)(`${baseUrl}/api/v1/${path}`, { signal, ...(body && { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
    refused = response.status >= 400 && response.status < 500;
    if (!response.ok) throw new Error(`The server refused with ${response.status}`);
    return { said: JSON.parse(new TextDecoder().decode(await readBytes(response, answerSize))) };
  });
  if (folder && !(await ask("me/folders/assignments", { slug, folderId: folder.id })).ok) return "folder";
  if (audience === "private") return;
  const link = `artifacts/${slug}/main-sharing`, now = await ask(link), { policy, revision } = now.ok ? Object(now.said) as Partial<SharingState> : {};
  if (!policy) return "unclear";
  if (policy.audience === "private" && !(await ask(link, { action: "custom", policy: { ...policy, audience }, expectedRevision: revision })).ok) return refused ? "access" : "unclear";
}
