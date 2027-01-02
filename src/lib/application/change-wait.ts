import { BadRequestError } from "@/lib/errors";
import { ApplicationResponseError, apiRequest, callApi } from "./api-dispatch";
import { streamSiteVersions } from "./site-version-events";

/** Below the 30 seconds that clients, proxies and the shutdown of the server commonly allow. */
export const MAX_WAIT_SECONDS = 25;
const RECONNECT_MS = 1_000;

type Wait = { slug: string; after?: string; data?: boolean; data_after?: number | null; timeout_seconds?: number };

/** Waits on the artifact's event feed. Its events only say when to look, and each look checks access again. */
export async function waitForChange(request: Request, { slug, after, data, data_after, timeout_seconds = 20 }: Wait) {
  if (data_after !== undefined && !data) throw new BadRequestError("data_after requires data:true");
  const end = AbortSignal.timeout(timeout_seconds * 1000), stop = AbortSignal.any([request.signal, end]);
  const path = `/api/v1/artifacts/${encodeURIComponent(slug)}/events`;
  let known = after, knownData = data_after;
  async function look() {
    const { versions, currentVersionId: versionId } = await callApi(request, "versions", { slug }) as { versions: { id: string }[]; currentVersionId: string };
    const dataUpdatedAt = data ? (await callApi(request, "data_freshness", { slug })).updatedAt as number | null : undefined;
    if (known === undefined) known = versionId;
    else if (!versions.some(version => version.id === known)) throw new BadRequestError("This artifact has no version with the ID in after");
    if (knownData === undefined) knownData = dataUpdatedAt;
    const changed = versionId !== known ? "version" : dataUpdatedAt !== knownData ? "data" : null;
    return { changed, versionId, after: known, dataUpdatedAt };
  }
  for (;;) {
    const response = await streamSiteVersions(apiRequest(request, path), { params: Promise.resolve({ slug }) }, stop);
    if (!stop.aborted && !response.ok) throw new ApplicationResponseError(response.status, await response.json());
    // The feed is open before the first look, so nothing falls between the two.
    const reader = stop.aborted ? undefined : response.body!.pipeThrough(new TextDecoderStream()).getReader();
    try {
      for (let open = true; open;) {
        const found = await look();
        if (found.changed || stop.aborted) return found;
        let event = false;
        while (open && !event) {
          const part = await reader!.read();
          open = !part.done;
          event = /^event: (?:version|data)$/m.test(part.value ?? "");
        }
      }
    } finally { await reader?.cancel(); }
    // The feed closes when access ends or a look fails. Opening it again tells which.
    if (!stop.aborted) await new Promise(resolve => setTimeout(resolve, RECONNECT_MS));
  }
}
