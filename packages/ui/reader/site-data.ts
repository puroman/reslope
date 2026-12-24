import { useCallback, useEffect, useRef, useState } from "react";

export const OFFICIAL_CHANGED = "reslope:official-changed";
const POLL_MS = 10_000;

type Failure = Error & { status?: number; code?: string };
export const refused = (error?: Failure) => [401, 403, 404].includes(error?.status ?? 0);

/** Calls the server and returns its answer. Fails with the server's own words, or with `failure` when it sent none. */
export async function call<T>(request: typeof fetch, url: string, failure: string, options: { method?: string; body?: unknown; editToken?: string | null; headers?: Record<string, string> } = {}): Promise<T> {
  const { method, body, editToken, headers } = options;
  const response = await request(url, {
    method, cache: "no-store", body: body === undefined ? undefined : JSON.stringify(body),
    headers: { ...headers, ...(body !== undefined && { "content-type": "application/json" }), ...(editToken && { "x-edit-token": editToken }) },
  }).catch(() => null);
  const data = await response?.json().catch(() => null);
  if (response?.ok && data) return data as T;
  throw Object.assign(new Error(typeof data?.error === "string" && data.error || failure), { status: response?.status, code: data?.code });
}

/**
 * Reads one resource of a site, and again on `reload`. Only the newest question is answered. A failed repeat keeps
 * what is on screen; a refusal removes it. With `live`, it follows official-version changes and polls while `live` says so.
 */
export function useSiteData<T>(request: typeof fetch, url: string, failure: string, { share, live }: { share?: string; live?: (data: T) => boolean } = {}) {
  const [state, setState] = useState<{ data?: T; error?: Failure }>({});
  const turn = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++turn.current;
    const next = await call<T>(request, url, failure, share ? { headers: { "x-artifact-share": share } } : {})
      .then(data => ({ data }), (error: Failure) => ({ error }));
    if (mine === turn.current) setState(shown => "data" in next || refused(next.error) ? next : { ...shown, ...next });
  }, [request, url, failure, share]);
  useEffect(() => {
    const turns = turn;
    void reload();
    return () => { turns.current++; };
  }, [reload]);
  const follows = Boolean(live), polls = Boolean(state.data && live?.(state.data));
  useEffect(() => {
    if (!follows) return;
    const again = () => { void reload(); };
    window.addEventListener(OFFICIAL_CHANGED, again);
    window.addEventListener("focus", again);
    const timer = polls ? setInterval(again, POLL_MS) : undefined;
    return () => { clearInterval(timer); window.removeEventListener(OFFICIAL_CHANGED, again); window.removeEventListener("focus", again); };
  }, [follows, polls, reload]);
  return { ...state, reload };
}

/** Marks a version as the official one, or clears the mark when no version is given. */
export async function changeOfficial(request: typeof fetch, slug: string, versionId: string | undefined, expectedRevision: number | undefined, words: { failure: string; conflict: string }) {
  try {
    await call(request, `/api/v1/artifacts/${slug}/official`, words.failure, { method: versionId ? "PUT" : "DELETE", body: { versionId, expectedRevision } });
  } catch (error) {
    throw (error as Failure).status === 409 ? new Error(words.conflict) : error;
  } finally {
    window.dispatchEvent(new Event(OFFICIAL_CHANGED));
  }
}
