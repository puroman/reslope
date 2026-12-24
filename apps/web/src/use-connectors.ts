import { useCallback, useEffect, useRef, useState } from "react";
import { useUi } from "@reslope/ui/runtime";
import type { LiveStatus } from "./live-view";

type State = { value?: LiveStatus; problem?: "failed" | "unavailable" };

/** An artifact's connectors as the server last described them. A failed repeat keeps them on screen; a refusal removes them. */
export function useConnectors(slug: string) {
  const { request } = useUi();
  const [state, setState] = useState<State>({});
  const root = `/api/v1/artifacts/${encodeURIComponent(slug)}/connectors`;
  const open = useRef(false);
  const read = useCallback(async (): Promise<State> => {
    const response = await request(root, { cache: "no-store", redirect: "error" }).catch(() => null);
    const value: LiveStatus | null = response?.ok ? await response.json().catch(() => null) : null;
    return value ? { value } : { problem: [401, 403, 404].includes(response?.status ?? 0) ? "unavailable" : "failed" };
  }, [request, root]);
  /** Resolves to the new description, or to nothing when it could not be read. */
  const load = useCallback(() => read().then(next => {
    if (!open.current) return;
    setState(shown => next.problem === "failed" && shown.value ? shown : next);
    return next.value;
  }), [read]);
  useEffect(() => {
    open.current = true;
    void load();
    return () => { open.current = false; };
  }, [load]);
  const send = (name: string, route: "secret" | "approve" | "run" | "google" | "linear", method: string, body?: unknown) =>
    request(`${root}/${encodeURIComponent(name)}/${route}`, {
      method, cache: "no-store", redirect: "error",
      ...(body !== undefined && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    });
  return { ...state, load, send, retry: () => { setState({}); void load(); } };
}
