import type { RuntimeReply } from "@reslope/contracts/artifact-data-runtime";
import { accessLost, backoff, errors, readResult, type ReadRequest, type SiteReply, type WriteTarget } from "./messages";
import type { Task } from "./tasks";

const maxRefreshes = 4;
const confirmMs = 2_000;

type Subscription = {
  id: number; read: ReadRequest; task: Task;
  loading: boolean; failures: number; retryAt: number;
  /** Writes that wait for the next refresh to finish. */
  waiting: Set<() => void>;
};
type Reads = {
  load: (body: string, signal: AbortSignal) => Promise<SiteReply | null>;
  send: (message: RuntimeReply) => void;
  refused: (reply: SiteReply) => void;
  /** The last subscription ended. */
  idle: () => void;
};

/** Runs the page's reads and keeps its subscriptions fresh, a few at a time and at the pace the server asks for. */
export function dataReads({ load, send, refused, idle }: Reads) {
  const subscriptions = new Map<number, Subscription>();
  const queue = new Set<Subscription>();
  let refreshes = 0;
  let pausedUntil = 0;
  let pauses = 0;
  let wake: ReturnType<typeof setTimeout> | undefined;

  async function run(id: number, read: ReadRequest, task: Task, subscription?: Subscription, refresh = false) {
    const startedAt = Date.now();
    const reply = await load(read.body, task.signal);
    if (task.signal.aborted) return;
    if (reply && accessLost(reply)) { refused(reply); return; }

    const limited = reply?.status === 429;
    if (limited) {
      const now = Date.now();
      const delay = now >= pausedUntil ? backoff(1000, pauses++) : 0;
      pausedUntil = Math.max(pausedUntil, now + Math.max(delay, reply.retryDelay));
    }
    const result = reply?.status === 200 ? readResult(read.action, reply.data) : undefined;
    if (result === undefined && refresh && subscription && (!reply || limited || reply.status >= 500)) {
      if (!limited) subscription.retryAt = Date.now() + Math.max(reply?.retryDelay ?? 0, backoff(1000, subscription.failures++));
      queue.delete(subscription);
      queue.add(subscription);
      return;
    }

    const answer = result !== undefined ? { result }
      : { error: limited ? errors.limit : reply?.status === 400 ? errors.invalid : errors.unavailable };
    send(refresh ? { method: "db.snapshot", params: { subscriptionId: id, ...answer } } : { id, ...answer });
    if (result !== undefined && startedAt >= pausedUntil) pauses = 0;
    if (result === undefined || !subscription) { task.finish(); return; }
    subscription.failures = 0;
    subscription.retryAt = 0;
  }

  function refreshNext() {
    clearTimeout(wake);
    const now = Date.now();
    let wakeAt = Infinity;
    for (const subscription of queue) {
      if (refreshes >= maxRefreshes) return;
      if (subscription.loading) continue;
      const readyAt = Math.max(pausedUntil, subscription.retryAt);
      if (readyAt > now) { wakeAt = Math.min(wakeAt, readyAt); continue; }
      queue.delete(subscription);
      refreshes++;
      const { waiting } = subscription;
      subscription.waiting = new Set();
      subscription.loading = true;
      void run(subscription.id, subscription.read, subscription.task, subscription, true).finally(() => {
        subscription.loading = false;
        for (const confirm of waiting) confirm();
        refreshes--;
        refreshNext();
      });
    }
    if (wakeAt < Infinity) wake = setTimeout(refreshNext, wakeAt - now);
  }

  return {
    size: () => subscriptions.size,
    get: (id: number, read: ReadRequest, task: Task) => { void run(id, read, task).finally(refreshNext); },
    subscribe(id: number, read: ReadRequest, task: Task) {
      const subscription: Subscription = { id, read, task, loading: true, failures: 0, retryAt: 0, waiting: new Set() };
      subscriptions.set(id, subscription);
      task.signal.addEventListener("abort", () => {
        subscriptions.delete(id);
        queue.delete(subscription);
        for (const confirm of subscription.waiting) confirm();
        if (subscriptions.size) return;
        clearTimeout(wake);
        idle();
      }, { once: true });
      void run(id, read, task, subscription).finally(() => { subscription.loading = false; refreshNext(); });
    },
    unsubscribe: (id: number) => subscriptions.get(id)?.task.finish(),
    refresh() {
      for (const subscription of subscriptions.values()) queue.add(subscription);
      refreshNext();
    },
    /** Shows a write in the page's own snapshots before the write reports back, unless that takes too long. */
    async showWrite(targets: WriteTarget[]) {
      const shown: Promise<void>[] = [];
      for (const subscription of subscriptions.values()) {
        if (!targets.some(({ path, collection }) => subscription.read.path === (subscription.read.action === "get" ? path : collection))) continue;
        queue.add(subscription);
        shown.push(new Promise(resolve => subscription.waiting.add(resolve)));
      }
      if (!shown.length) return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<void>(resolve => { timer = setTimeout(resolve, confirmMs); });
      refreshNext();
      await Promise.race([Promise.all(shown), late]);
      clearTimeout(timer);
    },
  };
}
