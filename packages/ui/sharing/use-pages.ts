import { useCallback, useEffect, useRef, useState } from "react";
import { failureText, sharingRequest } from "./sharing-request";

type Answer<Row> = { nextCursor?: string | null } & Record<string, Row[]>;

/** Reads a list page by page. `rows` stays null until this path has answered, so a failed read never looks like an empty list. */
export function usePages<Row>(request: typeof fetch, path: string | null, key: string) {
  const [state, setState] = useState<{ path: string; rows: Row[] | null; cursor: string | null; error: string }>();
  const [loading, setLoading] = useState(false);
  const latest = useRef<AbortController>(null);
  const read = useCallback(async (from?: { rows: Row[]; cursor: string }) => {
    latest.current?.abort();
    if (!path) return;
    const { signal } = latest.current = new AbortController();
    setLoading(true);
    try {
      const answer = await sharingRequest<Answer<Row>>(request, from ? `${path}&cursor=${encodeURIComponent(from.cursor)}` : path, { signal });
      if (signal.aborted) return;
      setState({ path, rows: [...from?.rows ?? [], ...answer[key]], cursor: answer.nextCursor ?? null, error: "" });
    } catch (failure) {
      if (signal.aborted) return;
      setState(shown => ({ ...shown?.path === path ? shown : { path, rows: null, cursor: null }, error: failureText(failure) }));
    }
    setLoading(false);
  }, [key, path, request]);
  useEffect(() => {
    void (async () => { await read(); })();
    return () => latest.current?.abort();
  }, [read]);
  const { rows = null, cursor = null, error = "" } = state?.path === path ? state : {};
  return { rows, error, loading, reload: () => read(), more: rows && cursor ? () => void read({ rows, cursor }) : undefined };
}
