export const POLL_INTERVAL_MS = 10_000;
const HELLO_TIMEOUT_MS = 5_000;

export type NewVersion = { id: string; number?: number };

/**
 * Reports each version of a site that follows `shown`, once. It listens to the server's stream, asks by itself while the
 * stream is silent, and rests while the tab is hidden. A stream that opens again starts with what was missed.
 */
export function followVersions({ stream, latest, shown, report }: {
  stream: string;
  /** The current version, or that this reader may no longer ask for it. */
  latest: () => Promise<{ id?: unknown; ended?: boolean }>;
  shown: string;
  report: (version: NewVersion) => void;
}): () => void {
  let source: EventSource | undefined, watchdog: ReturnType<typeof setTimeout> | undefined, poll: ReturnType<typeof setInterval> | undefined;
  const found = (id: unknown, number?: number) => {
    if (typeof id !== "string" || !id || id === shown) return;
    shown = id;
    report({ id, number });
  };
  const stopPolling = () => { clearTimeout(watchdog); clearInterval(poll); poll = undefined; };
  const rest = () => { stopPolling(); source?.close(); source = undefined; };
  async function ask() {
    const asking = poll;
    const { id, ended } = await latest();
    if (asking !== poll) return;
    if (ended) rest();
    else found(id);
  }
  const startPolling = () => {
    clearTimeout(watchdog);
    if (poll || !source) return;
    poll = setInterval(ask, POLL_INTERVAL_MS);
    void ask();
  };
  const listen = () => {
    if (source) return;
    source = new EventSource(stream);
    watchdog = setTimeout(startPolling, HELLO_TIMEOUT_MS);
    source.addEventListener("hello", stopPolling);
    source.addEventListener("version", event => {
      stopPolling();
      try {
        const { versionId, versionNumber } = JSON.parse((event as MessageEvent).data);
        found(versionId, versionNumber);
      } catch { /* The next event or poll corrects a malformed one. */ }
    });
    source.onerror = () => { if (source?.readyState === EventSource.CLOSED) startPolling(); };
  };
  const onVisibility = () => { if (document.hidden) rest(); else listen(); };
  onVisibility();
  document.addEventListener("visibilitychange", onVisibility);
  return () => { document.removeEventListener("visibilitychange", onVisibility); rest(); };
}
