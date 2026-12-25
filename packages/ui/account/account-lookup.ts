import { useEffect, useReducer, useState } from "react";

type Answer<T> = { owner: string; attempt: number; value?: T; error?: string };

export function useAccountLookup<T>(owner: string | undefined, load: () => Promise<T>) {
  const [attempt, retry] = useReducer((n: number) => n + 1, 0);
  const [answer, save] = useState<Answer<T>>();
  useEffect(() => {
    if (!owner) return;
    let cancelled = false;
    load().then(value => {
      if (!cancelled) save({ owner, attempt, value });
    }, cause => {
      if (cancelled) return;
      const error = cause instanceof Error ? cause.message : "Request failed";
      save(last => ({ owner, attempt, error, value: last?.owner === owner ? last.value : undefined }));
    });
    return () => { cancelled = true; };
  }, [attempt, owner, load]);

  const current = answer?.owner === owner ? answer : undefined;
  const status = current?.attempt !== attempt ? "loading" : current.error === undefined ? "success" : "error";
  return { status, value: current?.value, error: current?.error, retry,
    /** Takes the answer to a change instead of reading again. */
    set: (value: T) => { if (owner) save(last => ({ owner, attempt: Math.max(attempt, last?.attempt ?? 0), value })); } };
}
export type AccountLookup<T> = ReturnType<typeof useAccountLookup<T>>;
