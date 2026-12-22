import { useEffect, useState } from "react";
import { SEARCH_DEBOUNCE_MS, searchShouldRun } from "./share-model";

type Search<T> = (term: string, signal: AbortSignal) => Promise<T[]>;

/** Searches after a short pause in typing. Only the answer to the latest question is returned. */
export function useMemberSearch<T>(query: string, search: Search<T>) {
  const term = query.trim(), enabled = searchShouldRun(term);
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<{ term: string; attempt: number; search: Search<T>; hits: T[]; failed: boolean }>();
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const finish = (hits: T[], failed: boolean) => {
      if (!controller.signal.aborted) setAnswer({ term, attempt, search, hits, failed });
    };
    const timer = setTimeout(() => void search(term, controller.signal).then(hits => finish(hits, false), () => finish([], true)), SEARCH_DEBOUNCE_MS);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [attempt, enabled, search, term]);
  const current = enabled && answer?.term === term && answer.attempt === attempt && answer.search === search ? answer : null;
  return { hits: current?.hits ?? [], failed: current?.failed ?? false, searching: enabled && !current, retry: () => setAttempt(count => count + 1) };
}
