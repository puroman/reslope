import { EventEmitter } from "node:events";

export interface Connection {
  close(): Promise<void>;
}
/** Opens the way other servers' events arrive. `lost` may be called more than once. */
export type Connect<Event> = (receive: (topic: string, event: Event) => void, lost: () => void) => Promise<Connection>;

/** Delivers events by topic. `remote` returns null when this server is the only one. */
export function createChannel<Event>(remote: () => Connect<Event> | null, retryMs: number) {
  const listeners = new EventEmitter().setMaxListeners(0);
  let connection: Connection | null = null, opening: Promise<void> | null = null, missed = false, closed = false;
  const deliver = (topic: string, event?: Event) => { listeners.emit(topic, event); };

  function open() {
    const connect = remote();
    if (!connect || connection || opening || closed) return;
    let gone = false;
    const lost = () => {
      if (gone) return;
      gone = missed = true;
      connection = null;
      if (!closed) setTimeout(() => { if (listeners.eventNames().length) open(); }, retryMs).unref?.();
    };
    opening = connect(deliver, lost).then(opened => {
      if (gone) return;
      connection = opened;
      if (missed) for (const topic of listeners.eventNames()) deliver(topic as string);
      missed = false;
    }, lost).finally(() => { opening = null; });
  }

  return {
    deliver,
    /** Calls back without an event when some may have been missed, so the subscriber looks for itself. */
    subscribe(topic: string, callback: (event?: Event) => void): () => void {
      open();
      listeners.on(topic, callback);
      return () => { listeners.off(topic, callback); };
    },
    /** Whether events arrive now. */
    async ready(): Promise<boolean> {
      await opening;
      return !remote() || connection !== null;
    },
    async close(): Promise<void> {
      closed = true;
      listeners.removeAllListeners();
      await opening;
      const last = connection;
      connection = null;
      await last?.close().catch(() => {});
    },
  };
}
