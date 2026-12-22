import { retryDelay, type FeedClock } from "./feed";

/** Coming back to the window within this time asks nothing new. */
const RECENT = 10_000;

/** A value that a screen can follow. */
export function followed<T>(value: T) {
  const listeners = new Set<() => void>();
  return {
    getState: () => value,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    set(next: T) { value = next; listeners.forEach(listener => listener()); },
  };
}

/**
 * Asks the server the same question again and again while the reader can see the page: at a pace that depends on whether
 * they look at the answer, and later each time after failures. One question is on its way at a time.
 */
export function createPoll<T>({ ask, take, failed, every, clock }: {
  /** A question of several requests checks `current` before it changes anything: false once its answer no longer counts. */
  ask: (current: () => boolean) => Promise<T>; take: (answer: T) => void; failed: (cause: unknown) => void;
  every: { open: number; closed: number }; clock: FeedClock;
}) {
  let running = false, open = false;
  let turn: object | null = null;
  let startedAt = -Infinity, failures = 0, retryAt = 0;
  let stopTimer = () => {};
  /** When the next question is planned, and how soon one is wanted after the question on its way. */
  let nextAt = Infinity, early = Infinity;

  function schedule(ms: number) {
    stopTimer();
    const planned = running && clock.visible();
    nextAt = planned ? clock.now() + ms : Infinity;
    stopTimer = planned ? clock.after(Math.max(0, ms), () => void run()) : () => {};
  }
  function next() {
    const pace = Math.min(early, open ? every.open : every.closed);
    early = Infinity;
    schedule(failures ? retryAt - clock.now() : pace);
  }
  /** Asks as soon as failures allow. A question already on its way will do. */
  function soon() { if (!turn) schedule(retryAt - clock.now()); }
  /** Asks once more within this time, or as soon as failures allow, even if a question is on its way. */
  function within(ms: number) {
    if (turn) early = ms;
    else if (nextAt > clock.now() + ms) schedule(Math.max(ms, retryAt - clock.now()));
  }

  async function run() {
    const own = turn = {};
    startedAt = clock.now();
    try {
      const answer = await ask(() => turn === own);
      if (turn !== own) return;
      failures = retryAt = 0;
      take(answer);
    } catch (cause) {
      if (turn !== own) return;
      retryAt = clock.now() + retryDelay(++failures);
      failed(cause);
    }
    turn = null;
    next();
  }
  return {
    start() {
      running = true;
      soon();
      return () => { running = false; turn = null; stopTimer(); };
    },
    soon, within,
    /** Ignores the answer on its way, because it may predate a change. */
    discard() { turn = null; next(); },
    /** The reader opened or closed the place where the answer shows. */
    watched(now: boolean) {
      const opened = now && !open;
      open = now;
      if (opened) soon();
    },
    visibilityChanged() { if (clock.visible()) soon(); else stopTimer(); },
    focused() { if (clock.now() - startedAt >= RECENT) soon(); },
  };
}
export type Poll = ReturnType<typeof createPoll>;
