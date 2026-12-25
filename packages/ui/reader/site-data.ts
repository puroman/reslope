import { useCallback, useEffect, useRef, useState } from "react";

export const OFFICIAL_CHANGED = "reslope:official-changed";

type Failure = Error & { status?: number; code?: string };
/** For a call that keeps its dialog closed to everything else: without an answer, the reader gets the dialog back. */
export const answerInTime = () => AbortSignal.timeout(30_000);
const refused = (error?: Failure) => [401, 403, 404].includes(error?.status ?? 0);

/** Calls the server and returns its answer. Fails with the server's own words, or with `failure` when it sent none. */
export async function call<T>(request: typeof fetch, url: string, failure: string, options: { method?: string; body?: unknown; signal?: AbortSignal; editToken?: string | null; headers?: Record<string, string> } = {}): Promise<T> {
  const { method, body, signal, editToken, headers } = options;
  const response = await request(url, {
    method, signal, cache: "no-store", body: body === undefined ? undefined : JSON.stringify(body),
    headers: { ...headers, ...(body !== undefined && { "content-type": "application/json" }), ...(editToken && { "x-edit-token": editToken }) },
  }).catch(() => null);
  const data = await response?.json().catch(() => null);
  if (response?.ok && data) return data as T;
  throw Object.assign(new Error(typeof data?.error === "string" && data.error || failure), { status: response?.status, code: data?.code });
}

/**
 * Reads one resource of a site, and again on `reload`. Only the newest question is answered. A failed repeat keeps
 * what is on screen; a refusal removes it. The error of a refusal has the server's words, any other says `failure`, and
 * `again` takes it away and reads once more. Without a `url` it reads nothing. With `live`, it follows changes of the versions made here.
 */
export function useSiteData<T>(request: typeof fetch, url: string | undefined, failure: string, { share, live }: { share?: string; live?: boolean } = {}) {
  const [state, setState] = useState<{ data?: T; error?: Failure }>({});
  const turn = useRef(0);
  const reload = useCallback(async () => {
    if (!url) return;
    const mine = ++turn.current;
    const next = await call<T>(request, url, failure, share ? { headers: { "x-artifact-share": share } } : {})
      .then(data => ({ data }), (error: Failure) => ({ error: refused(error) ? error : new Error(failure) }));
    if (mine === turn.current) setState(shown => "data" in next || refused(next.error) ? next : { ...shown, ...next });
  }, [request, url, failure, share]);
  useEffect(() => {
    const turns = turn;
    void reload();
    return () => { turns.current++; };
  }, [reload]);
  useEffect(() => {
    if (!live) return;
    const again = () => { void reload(); };
    window.addEventListener(OFFICIAL_CHANGED, again);
    window.addEventListener("focus", again);
    return () => { window.removeEventListener(OFFICIAL_CHANGED, again); window.removeEventListener("focus", again); };
  }, [live, reload]);
  const again = refused(state.error) ? undefined : () => { setState(({ data }) => ({ data })); void reload(); };
  return { ...state, reload, again };
}
