import { useEffect, useState } from "react";
import { Button } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";
import { outcome } from "./data-view";
import { panelNote } from "./reader-panel";

/** Asks for artifact data. Resolves to null when no answer came. */
export const askData = (request: typeof fetch, url: string, signal: AbortSignal, body?: string) => request(url, {
  cache: "no-store", redirect: "error", signal, ...(body && { method: "POST", headers: { "content-type": "application/json" }, body }),
}).catch(() => null);

/** Reads data while its view is open; an empty address asks nothing. `onMalformed` hears of a question the server no longer accepts. */
export function useData<T>(url: string, body: string | undefined, onRefused: () => void, onMalformed = onRefused) {
  const { request } = useUi();
  const [state, setState] = useState<{ value?: T; failed?: boolean }>({});
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    void (async () => {
      const response = await askData(request, url, controller.signal, body);
      const result = outcome(response?.status);
      const value: T | null = result === "answered" ? await response!.json().catch(() => null) : null;
      if (controller.signal.aborted) return;
      if (result === "refused") (response!.status === 400 ? onMalformed : onRefused)();
      else setState(value ? { value } : { failed: true });
    })();
    return () => controller.abort();
  }, [attempt, body, onRefused, onMalformed, request, url]);
  return { ...state, retry: () => { setState({}); setAttempt(count => count + 1); } };
}

export function DataPending({ failed, retry }: { failed?: boolean; retry: () => void }) {
  const { t } = useUi();
  if (!failed) return <p className={panelNote} role="status">{t("Loading data…")}</p>;
  return <div>
    <p className={panelNote} role="alert">{t("Could not load artifact data.")}</p>
    <Button size="sm" onClick={retry}>{t("Retry")}</Button>
  </div>;
}
