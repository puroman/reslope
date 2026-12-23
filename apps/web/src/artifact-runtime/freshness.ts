import { record, type SiteReply } from "./messages";

/** When the data last changed: a time, null for never, undefined while unknown. */
export type FreshnessListener = (time: number | null | undefined) => void;

export function freshnessWatch(load: (signal: AbortSignal) => Promise<SiteReply | null>, hidden: () => boolean, known: () => void) {
  let listener: FreshnessListener | undefined;
  let loading: AbortController | undefined;
  let changed = false;
  let available = false;

  function forget() {
    loading?.abort();
    loading = undefined;
    changed = false;
  }

  async function check() {
    if (!listener || hidden()) return;
    // The answer on its way may be older than the change that asked again.
    if (loading) { changed = true; return; }
    const controller = loading = new AbortController();
    const reply = await load(controller.signal);
    if (loading !== controller) return;
    loading = undefined;
    const time = reply?.status === 200 && record(reply.data) ? reply.data.updatedAt : undefined;
    const answered = time === null || typeof time === "number";
    if (reply) available = answered;
    listener?.(answered ? time : undefined);
    if (answered) known();
    if (changed) { changed = false; void check(); }
  }

  return {
    check,
    watched: () => listener !== undefined,
    available: () => available,
    watch(next: FreshnessListener) { listener = next; },
    /** The time shown may no longer be this viewer's to see. */
    withdraw(forGood: boolean) {
      if (forGood) available = false;
      forget();
      listener?.(undefined);
    },
    stop() { listener = undefined; available = false; forget(); },
  };
}
