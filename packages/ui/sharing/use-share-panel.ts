import { useCallback, useEffect, useRef, useState } from "react";
import type { ShareMemberResult, SharePanelData } from "@reslope/contracts/share-panel";
import { sharingRequest } from "./sharing-request";

/** Loads who has access and what the viewer may change. A failed read drops both. */
export function useSharePanelData(slug: string, enabled: boolean, request: typeof fetch) {
  const [data, setData] = useState<SharePanelData | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");
  const latest = useRef<AbortController>(null);
  const endpoint = `/api/v1/artifacts/${encodeURIComponent(slug)}/sharing?panel=1`;
  const load = useCallback(async (cursor?: string) => {
    latest.current?.abort();
    const { signal } = latest.current = new AbortController();
    setState("loading");
    try {
      const page = await sharingRequest<SharePanelData>(request, endpoint + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""), { signal });
      if (signal.aborted) return;
      setData(shown => {
        if (!cursor || !shown) return page;
        const known = new Set(shown.bindings.map(row => row.id));
        return { ...page, bindings: [...shown.bindings, ...page.bindings.filter(row => !known.has(row.id))] };
      });
      setState("idle");
    } catch {
      if (signal.aborted) return;
      setData(null);
      setState("failed");
    }
  }, [endpoint, request]);
  useEffect(() => {
    if (!enabled) return;
    void (async () => { await load(); })();
    return () => latest.current?.abort();
  }, [enabled, load]);
  const search = useCallback(async (term: string, signal: AbortSignal) =>
    (await sharingRequest<{ members: ShareMemberResult[] }>(request, `${endpoint}&q=${encodeURIComponent(term)}`, { signal })).members,
  [endpoint, request]);
  return { data, setData, load, search, loading: state === "loading", failed: state === "failed" };
}
