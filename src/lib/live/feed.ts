const KEEPALIVE_MS = 25_000;
/** Changes that arrive together are announced once. */
const DATA_WINDOW_MS = 250;

/** What a reader may see of an artifact's shared data. `policy` changes when that does, `digest` when the visible data does. */
export interface DataAccess {
  policy: string;
  digest(): Promise<string | undefined>;
}

/** Every answer must be current: access may have ended since the last one. */
export interface FeedSource {
  /** Null when the reader has lost access, "disabled" when there is no shared data to follow. */
  data(): Promise<DataAccess | "disabled" | null>;
  /** The current version if it is not `shown`. Null when the reader has lost access. */
  version(shown: string): Promise<{ id?: string; number?: number } | null>;
  subscribe(topic: "version" | "data", wake: () => void): () => void;
  /** Whether events arrive at all. Without them the feed still looks at every keepalive. */
  ready(): Promise<boolean>;
}

export interface FeedOptions {
  slug: string;
  /** The version whose page is asking. It follows only the shared data. Null for the reader around it, which follows both. */
  page: string | null;
  /** The version the reader shows already. */
  shown: string;
  /** Whether that version has shared data. */
  hasData: boolean;
  /** What the page was allowed when the feed opened. */
  policy?: string;
  signal: AbortSignal;
  track?(work: Promise<void>): void;
}

type Cause = "hello" | "keepalive" | "version" | "data";

/** Server-sent events about one artifact. Each event only says that something changed: the reader asks for it again. */
export function openFeed(source: FeedSource, { slug, page, shown, hasData, policy, signal, track }: FeedOptions): ReadableStream<Uint8Array> {
  let stop = () => {};
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      let closed = false, digest: string | undefined, work = Promise.resolve(), window: ReturnType<typeof setTimeout> | undefined;
      const write = (text: string) => { if (!closed) controller.enqueue(encoder.encode(text)); };
      const send = (event: string, data: object = {}) => write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      const close = () => {
        if (closed) return;
        stop();
        controller.close();
      };

      /** Follows the shared data. Returns false when the page can no longer use it. */
      async function followData(cause: Cause): Promise<boolean> {
        const access = await source.data();
        if (!access || access === "disabled") {
          if (cause === "data") return true; // the change of access has its own event
          policy = digest = undefined;
          if (page !== null) send(access ?? "revoke");
          return page === null;
        }
        const changed = access.policy !== policy;
        if (changed) {
          if (cause === "data") return true;
          policy = access.policy;
          digest = undefined;
          if (page !== null) send("policy");
        }
        if (!changed && cause !== "data" && cause !== "hello") return true;
        const next = await (page === null ? access.digest().catch(() => undefined) : access.digest());
        if (next === undefined) return true;
        if (cause === "data" && digest !== undefined && digest !== next) send("data");
        digest = next;
        return true;
      }

      async function check(cause: Cause) {
        if (closed) return;
        if (cause === "data") window = undefined; // not before, or changes would pile up behind a slow look
        const data = page !== null || cause === "data" || cause === "version" || (cause === "hello" ? hasData : policy !== undefined);
        if (data && !await followData(cause)) return close();
        if (cause === "hello") write(`retry: 5000\nevent: hello\ndata: ${JSON.stringify({ slug })}\n\n`);
        const next = page === null && cause !== "data" && !closed ? await source.version(shown) : {};
        if (!next) return close();
        if (cause === "keepalive") write(": keepalive\n\n");
        if (next.id === undefined) return;
        shown = next.id;
        send("version", { slug, versionId: next.id, versionNumber: next.number });
      }

      /** One check at a time, in order. A failed look at the data waits for the next change; anything else ends the feed and the reader reconnects. */
      const wake = (cause: Cause) => {
        work = work.then(() => check(cause)).catch(() => { if (cause !== "data") close(); });
        track?.(work);
      };
      const leave = [
        source.subscribe("version", () => wake("version")),
        source.subscribe("data", () => { window ??= setTimeout(wake, DATA_WINDOW_MS, "data" as const); }),
      ];
      const keepalive = setInterval(wake, KEEPALIVE_MS, "keepalive" as const);
      stop = () => {
        closed = true;
        clearTimeout(window);
        clearInterval(keepalive);
        for (const unsubscribe of leave) unsubscribe();
        signal.removeEventListener("abort", close);
      };
      signal.addEventListener("abort", close, { once: true });
      source.ready().catch(() => false).then(ready => {
        if (ready) wake("hello");
        else if (page !== null) close();
      }).catch(close);
    },
    cancel: () => stop(),
  });
}
