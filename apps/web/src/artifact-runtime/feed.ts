import { backoff, type SiteReply } from "./messages";

const retryMs = 5_000;
export type FeedEvent = "hello" | "data" | "policy" | "disabled" | "revoke";

type Feed = {
  open: (signal: AbortSignal) => Promise<SiteReply & { events?: ReadableStream<string> }>;
  wanted: () => boolean;
  receive: (event: FeedEvent) => void;
  refused: (reply: SiteReply) => void;
  /** A feed that had been working ended. */
  lost: () => void;
};

/** Keeps one event stream open while it is wanted, and waits longer after each failure. */
export function eventFeed({ open, wanted, receive, refused, lost }: Feed) {
  let connection: { stop: () => void } | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let retryAt = 0;
  let failures = 0;

  async function connect() {
    const controller = new AbortController();
    // A stream that has not said hello by then is as good as closed.
    const watchdog = setTimeout(() => controller.abort(), retryMs);
    const current = connection = { stop: () => { clearTimeout(watchdog); controller.abort(); } };
    let greeted = false;
    let delay = 0;
    try {
      const reply = await open(controller.signal);
      if (connection !== current) return;
      if (!reply.events) {
        delay = reply.retryDelay;
        refused(reply);
        return;
      }
      const reader = reply.events.getReader();
      let buffer = "";
      while (buffer.length <= 4096) {
        const { done, value } = await reader.read();
        if (done || connection !== current) break;
        const messages = (buffer + value).split("\n\n");
        buffer = messages.pop()!;
        for (const message of messages) {
          const event = /^event: (hello|data|policy|disabled|revoke)$/m.exec(message)?.[1] as FeedEvent | undefined;
          if (!event) continue;
          if (event === "hello") {
            clearTimeout(watchdog);
            failures = 0;
            greeted = true;
          }
          receive(event);
          if (event === "revoke" || event === "disabled" || connection !== current) return;
        }
      }
    } catch { /* Polling goes on while the stream is unavailable. */ }
    finally {
      current.stop();
      if (connection === current) {
        connection = undefined;
        retryAt = Date.now() + Math.max(delay, backoff(retryMs, failures++));
        if (greeted) lost();
        start();
      }
    }
  }

  function start() {
    if (!wanted() || connection || retry !== undefined) return;
    const wait = retryAt - Date.now();
    if (wait <= 0) { void connect(); return; }
    retry = setTimeout(() => { retry = undefined; start(); }, wait);
  }

  function stop() {
    clearTimeout(retry);
    retry = undefined;
    connection?.stop();
    connection = undefined;
  }

  return { start, stop, reset() { stop(); retryAt = 0; failures = 0; } };
}
