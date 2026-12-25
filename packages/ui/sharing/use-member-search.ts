import { useEffect, useState } from "react";

export const MIN_SEARCH_CHARS = 2;
const SEARCH_DEBOUNCE_MS = 250;
export const searchShouldRun = (query: string) => query.trim().length >= MIN_SEARCH_CHARS;
export const isEmailLike = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());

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
  const shown = enabled && answer?.term === term ? answer : null, current = shown?.attempt === attempt && shown.search === search;
  // The same question asked again keeps its last answer on screen until the new one is here.
  return { hits: shown?.hits ?? [], failed: Boolean(current && shown?.failed), searching: enabled && !current, retry: () => setAttempt(count => count + 1) };
}
